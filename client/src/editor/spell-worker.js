// Spell-checking worker: Hunspell (the engine used by LibreOffice and Firefox) compiled to
// WebAssembly. Runs off the main thread; dictionaries are loaded on demand from /dicts/.
import { loadModule } from 'hunspell-asm';

let factoryPromise = null;
const spellers = new Map(); // lang -> Promise<Hunspell>
const personal = new Set();

function getSpeller(lang) {
  if (!spellers.has(lang)) {
    spellers.set(lang, (async () => {
      factoryPromise ||= loadModule();
      const factory = await factoryPromise;
      const [aff, dic] = await Promise.all(['aff', 'dic'].map(async (ext) => {
        const res = await fetch(`/dicts/${lang}.${ext}`);
        if (!res.ok) throw new Error(`Dictionary ${lang} not available`);
        return new Uint8Array(await res.arrayBuffer());
      }));
      const hs = factory.create(factory.mountBuffer(aff, `${lang}.aff`), factory.mountBuffer(dic, `${lang}.dic`));
      for (const w of personal) hs.addWord(w);
      return hs;
    })());
  }
  return spellers.get(lang);
}

function correct(hs, raw) {
  const word = raw.replace(/’/g, "'");
  if (personal.has(word) || personal.has(word.toLowerCase())) return true;
  if (hs.spell(word)) return true;
  // "students'" → "students"; Italian "po'" is in the dictionary with its apostrophe.
  if (word.endsWith("'") && hs.spell(word.slice(0, -1))) return true;
  // Hyphenated compounds are fine when every part is.
  if (word.includes('-')) return word.split('-').every((p) => !p || hs.spell(p));
  return false;
}

self.onmessage = async ({ data }) => {
  const { id, type } = data;
  try {
    if (type === 'personal') {
      for (const w of data.words) personal.add(w);
      for (const p of spellers.values()) p.then((hs) => data.words.forEach((w) => hs.addWord(w))).catch(() => {});
      self.postMessage({ id, ok: true });
    } else if (type === 'check') {
      const hs = await getSpeller(data.lang);
      self.postMessage({ id, bad: data.words.filter((w) => !correct(hs, w)) });
    } else if (type === 'suggest') {
      const hs = await getSpeller(data.lang);
      self.postMessage({ id, suggestions: hs.suggest(data.word.replace(/’/g, "'")).slice(0, 7) });
    }
  } catch (err) {
    self.postMessage({ id, error: String(err.message || err) });
  }
};
