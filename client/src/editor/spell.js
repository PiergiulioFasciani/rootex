// Spell checking in the editor: red underlines on misspelled words in the prose (never in
// commands, maths, labels or the preamble), with suggestions and a personal dictionary.
import { StateEffect, Compartment } from '@codemirror/state';
import { EditorView, Decoration, ViewPlugin } from '@codemirror/view';
import { proseRanges } from './latex-structure.js';
import { api } from '../api.js';

const WORD = /[\p{L}\p{M}]+(?:['’-][\p{L}\p{M}]+)*['’]?/gu;
const MARGIN = 3000; // also check a little beyond the visible area

/** One checker per browser tab: a Web Worker running Hunspell, plus caches. */
export class SpellChecker {
  constructor() {
    this.worker = null;
    this.lang = 'en-US';
    this.enabled = true;
    this.cache = new Map(); // `${lang}\0${word}` -> true (ok) / false (misspelled)
    this.ignored = new Set();
    this.personal = new Set();
    this.pending = new Map();
    this.seq = 0;
    this.version = 0;
    this.listeners = new Set();
  }

  start() {
    if (this.worker) return;
    this.worker = new Worker('/spell-worker.js', { type: 'module' });
    this.worker.onmessage = ({ data }) => {
      const p = this.pending.get(data.id);
      if (!p) return;
      this.pending.delete(data.id);
      if (data.error) p.reject(new Error(data.error)); else p.resolve(data);
    };
    api.get('/api/me/words').then(({ words }) => {
      words.forEach((w) => this.personal.add(w));
      this.call({ type: 'personal', words });
      this.changed();
    }).catch(() => {});
  }

  call(msg) {
    const id = ++this.seq;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      this.worker.postMessage({ id, ...msg });
    });
  }

  key(word) { return `${this.lang}\u0000${word}`; }
  status(word) { return this.cache.get(this.key(word)); }
  isBad(word) { return this.status(word) === false && !this.ignored.has(word) && !this.personal.has(word); }

  async check(words) {
    const todo = [...new Set(words)].filter((w) => this.status(w) === undefined);
    if (!todo.length) return false;
    for (const w of todo) this.cache.set(this.key(w), true); // optimistic, avoids duplicate requests
    try {
      const { bad } = await this.call({ type: 'check', lang: this.lang, words: todo });
      for (const w of bad) this.cache.set(this.key(w), false);
      return bad.length > 0;
    } catch (err) {
      console.warn('[spell]', err.message);
      return false;
    }
  }

  async suggest(word) {
    try { return (await this.call({ type: 'suggest', lang: this.lang, word })).suggestions; } catch { return []; }
  }

  async addToDictionary(word) {
    this.personal.add(word);
    this.call({ type: 'personal', words: [word] });
    this.changed();
    await api.post('/api/me/words', { word });
  }

  ignore(word) { this.ignored.add(word); this.changed(); }

  setLang(lang) { if (lang && lang !== this.lang) { this.lang = lang; this.changed(); } }
  setEnabled(on) { this.enabled = on; this.changed(); }
  changed() { this.version += 1; for (const fn of this.listeners) fn(); }
}

export const spellChecker = new SpellChecker();
const refresh = StateEffect.define();

/** Misspelled-word spans in a range: [{from, to, word}]. */
export function misspellingsIn(state, from, to) {
  const out = [];
  for (const [a, b] of proseRanges(state, from, to)) {
    const text = state.sliceDoc(a, b);
    WORD.lastIndex = 0;
    for (let m = WORD.exec(text); m; m = WORD.exec(text)) {
      const w = m[0];
      if (spellChecker.isBad(w)) out.push({ from: a + m.index, to: a + m.index + w.length, word: w });
    }
  }
  return out;
}

function wordsIn(state, from, to) {
  const words = [];
  for (const [a, b] of proseRanges(state, from, to)) {
    const text = state.sliceDoc(a, b);
    WORD.lastIndex = 0;
    for (let m = WORD.exec(text); m; m = WORD.exec(text)) {
      const w = m[0];
      const prev = text[m.index - 1] || state.sliceDoc(a + m.index - 1, a + m.index);
      // Skip what is almost never a spelling mistake: one letter, ACRONYMS, camelCase, "3rd".
      if ([...w].length < 2 || /\p{Lu}/u.test([...w].slice(1).join('')) || /\d/.test(prev)) continue;
      words.push(w);
    }
  }
  return words;
}

const badMark = Decoration.mark({ class: 'cm-spell-bad', attributes: { title: 'Possible spelling mistake. Right-click for suggestions.' } });

const spellPlugin = ViewPlugin.fromClass(class {
  constructor(view) {
    this.view = view;
    this.decorations = Decoration.none;
    this.timer = null;
    this.onChange = () => view.dispatch({ effects: refresh.of(null) });
    spellChecker.listeners.add(this.onChange);
    this.schedule();
  }

  update(u) {
    if (u.docChanged || u.viewportChanged || u.transactions.some((tr) => tr.effects.some((e) => e.is(refresh)))) {
      this.decorations = this.build(u.view);
      this.schedule();
    }
  }

  range(view) {
    const { from, to } = view.viewport;
    return [Math.max(0, from - MARGIN), Math.min(view.state.doc.length, to + MARGIN)];
  }

  schedule() {
    clearTimeout(this.timer);
    this.timer = setTimeout(async () => {
      if (!spellChecker.enabled) return;
      const [from, to] = this.range(this.view);
      const changed = await spellChecker.check(wordsIn(this.view.state, from, to));
      if (changed) this.onChange();
    }, 250);
  }

  build(view) {
    if (!spellChecker.enabled) return Decoration.none;
    const [from, to] = this.range(view);
    return Decoration.set(misspellingsIn(view.state, from, to).map((m) => badMark.range(m.from, m.to)));
  }

  destroy() {
    clearTimeout(this.timer);
    spellChecker.listeners.delete(this.onChange);
  }
}, { decorations: (v) => v.decorations });

export const spellCheckCompartment = new Compartment();
export const spellCheck = () => {
  spellChecker.start();
  return spellPlugin;
};
