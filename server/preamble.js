// Reads and edits a document's preamble for the toolbar: the document font (a marked block),
// the base font size (\documentclass option) and packages that toolbar actions need
// (xcolor for colours, graphicx for images…). Pure text functions; the routes apply them to
// the project's main file through the live-collaboration layer.
import { FONTS, FONT_PACKAGES, fontById, fontVariant } from './fonts.js';

const BLOCK_START = /^% Font: (.+?) \(chosen in RooTeX's font menu[^)]*\)\s*$/;
const BLOCK_END = /^% End of font\s*$/;
const DISABLED = '% [replaced by the font menu] ';
const STANDARD_CLASSES = new Set(['article', 'report', 'book', 'amsart', 'amsbook', 'amsproc', 'scrartcl', 'scrreprt', 'scrbook', 'extarticle', 'extreport', 'memoir', 'letter', 'proc']);

const uncomment = (line) => line.replace(/(?<!\\)%.*$/, '');

function documentclass(lines) {
  for (let i = 0; i < lines.length; i++) {
    const m = uncomment(lines[i]).match(/\\documentclass\s*(?:\[([^\]]*)\])?\s*\{([^}]*)\}/);
    if (m) return { line: i, options: (m[1] || '').split(',').map((s) => s.trim()).filter(Boolean), cls: m[2].trim() };
  }
  return null;
}

function packagesLoaded(lines, end) {
  const set = new Set();
  for (let i = 0; i < end; i++) {
    const code = uncomment(lines[i]);
    for (const m of code.matchAll(/\\(?:usepackage|RequirePackage)\s*(?:\[[^\]]*\])?\s*\{([^}]*)\}/g)) {
      for (const p of m[1].split(',')) set.add(p.trim());
    }
  }
  return set;
}

export function analysePreamble(text) {
  const lines = text.split('\n');
  const end = lines.findIndex((l) => /^\s*\\begin\{document\}/.test(uncomment(l)));
  const dc = documentclass(lines);
  const pre = end < 0 ? lines.length : end;
  let block = null;
  for (let i = 0; i < pre; i++) {
    const m = lines[i].match(BLOCK_START);
    if (m) {
      let j = i + 1;
      while (j < pre && !BLOCK_END.test(lines[j])) j++;
      block = { start: i, end: Math.min(j, pre - 1), name: m[1] };
      break;
    }
  }
  const packages = packagesLoaded(lines, pre);
  const size = dc?.options.find((o) => /^\d+(\.\d+)?pt$/.test(o)) || null;
  let font = null;
  if (block) font = FONTS.find((f) => f.name === block.name) || null;
  else {
    // Not chosen with the menu: recognise common setups, for display only.
    const sans = lines.slice(0, pre).some((l) => /\\renewcommand\*?\s*\{?\\familydefault\}?\s*\{?\\sfdefault/.test(uncomment(l)));
    if (packages.has('newtxtext') || packages.has('mathptmx') || packages.has('times') || packages.has('tgtermes')) font = fontById('times');
    else if (packages.has('newpxtext') || packages.has('mathpazo') || packages.has('palatino') || packages.has('tgpagella')) font = fontById('palatino');
    else if (packages.has('helvet') && sans) font = fontById('helvetica');
    else {
      for (const f of FONTS) {
        const pk = f.variants.flatMap((v) => v.preamble).map((l) => (l.match(/\{([^}]*)\}$/) || [])[1]);
        if (f.id !== 'lmodern' && f.id !== 'lmsans' && pk.some((p) => p && packages.has(p))) { font = f; break; }
      }
      if (!font && packages.has('lmodern')) font = fontById(sans ? 'lmsans' : 'lmodern');
    }
  }
  return {
    ok: end >= 0 && !!dc,
    cls: dc?.cls || null,
    standardClass: dc ? STANDARD_CLASSES.has(dc.cls) : false,
    size,
    font: font ? { id: font.id, name: font.name, managed: !!block } : null,
    packages: [...packages],
  };
}

/**
 * Apply changes to a document:
 *   font: a font id, or 'default' to remove the menu's font block
 *   size: '10pt' | '11pt' | '12pt' (the \documentclass option)
 *   packages: [{ name, options }] to load if missing
 * Returns the new text (unchanged if nothing applied).
 */
export function applyPreamble(text, { font, size, packages = [] } = {}) {
  let lines = text.split('\n');
  const endOf = () => lines.findIndex((l) => /^\s*\\begin\{document\}/.test(uncomment(l)));
  if (endOf() < 0 || !documentclass(lines)) throw new Error('This file has no \\documentclass … \\begin{document} preamble.');

  // Packages go before hyperref (which should load last), else just before \begin{document}.
  const insertAt = () => {
    const end = endOf();
    const hyper = lines.findIndex((l, i) => i < end && /\\usepackage\s*(?:\[[^\]]*\])?\s*\{[^}]*\bhyperref\b/.test(uncomment(l)));
    const block = lines.findIndex((l, i) => i < end && BLOCK_START.test(l));
    return Math.min(...[end, hyper, block].filter((i) => i >= 0));
  };

  if (font !== undefined) {
    // Remove our previous block and bring back font lines we had set aside.
    const start = lines.findIndex((l) => BLOCK_START.test(l));
    if (start >= 0) {
      let j = start + 1;
      while (j < lines.length && !BLOCK_END.test(lines[j]) && !/^\s*\\begin\{document\}/.test(lines[j])) j++;
      lines.splice(start, (BLOCK_END.test(lines[j] || '') ? j : j - 1) - start + 1);
    }
    lines = lines.map((l) => (l.startsWith(DISABLED) ? l.slice(DISABLED.length) : l));
    if (font && font !== 'default') {
      const f = fontById(font);
      if (!f) throw new Error('Unknown font.');
      const v = fontVariant(f);
      if (!v) throw new Error(`${f.name} isn't installed on this server.`);
      // Set aside lines that load another main font, so they don't fight the new one.
      const end = endOf();
      for (let i = 0; i < end; i++) {
        const code = uncomment(lines[i]).trim();
        const m = code.match(/^\\usepackage\s*(?:\[[^\]]*\])?\s*\{([^}]*)\}$/);
        const loadsFont = m && m[1].split(',').every((p) => FONT_PACKAGES.has(p.trim()));
        const setsFamily = /^\\renewcommand\*?\s*\{?\\familydefault\}?/.test(code);
        if (loadsFont || setsFamily) lines[i] = DISABLED + lines[i];
      }
      const at = insertAt();
      lines.splice(at, 0, `% Font: ${f.name} (chosen in RooTeX's font menu; edit freely)`, ...v.preamble, '% End of font');
    }
  }

  if (size) {
    if (!/^\d+(\.\d+)?pt$/.test(size)) throw new Error('Invalid size.');
    const dc = documentclass(lines);
    const opts = dc.options.filter((o) => !/^\d+(\.\d+)?pt$/.test(o));
    opts.unshift(size);
    lines[dc.line] = lines[dc.line].replace(/\\documentclass\s*(?:\[[^\]]*\])?\s*\{/, `\\documentclass[${opts.join(', ')}]{`);
  }

  if (packages.length) {
    const loaded = packagesLoaded(lines, endOf());
    const add = [];
    for (const p of packages) {
      const name = String(p.name || '').trim();
      if (!/^[A-Za-z0-9-]+$/.test(name) || loaded.has(name)) continue;
      const options = String(p.options || '').trim();
      if (options && !/^[A-Za-z0-9=,.\- ]+$/.test(options)) continue;
      add.push(`\\usepackage${options ? `[${options}]` : ''}{${name}}`);
      loaded.add(name);
    }
    if (add.length) lines.splice(insertAt(), 0, ...add);
  }
  return lines.join('\n');
}
