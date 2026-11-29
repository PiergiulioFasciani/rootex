// Structure-aware LaTeX word counter: a JavaScript port of latexwc 3.2's analysis engine.
//
// Counts words (and numbers and formulas) and shows exactly where they are: by section,
// inside or outside tables, and by type of text (body, lists, quotations, theorems, headings,
// title, abstract, footnotes, table cells, captions, ...), with running totals through the
// document. It follows \input/\include/\subfile/\import and skips comments, the preamble
// (except \title and the author block), maths, citations, references, labels and URLs.
//
// The scanner below mirrors the Python original step by step (see test/wordcount.test.js,
// which checks both produce identical numbers), so behaviour stays easy to compare.
import crypto from 'node:crypto';

export const VERSION = '3.2';

export const CATEGORIES = [
  ['text', 'Body text'],
  ['list', 'Lists (itemize, enumerate, description)'],
  ['quote', 'Quotations (quote, quotation, verse)'],
  ['theorem', 'Theorems, proofs, definitions'],
  ['heading', 'Section headings'],
  ['title', 'Document title'],
  ['frontmatter', 'Author, affiliation, date, keywords'],
  ['abstract', 'Abstract'],
  ['footnote', 'Footnotes / margin notes'],
  ['table_header', 'Table header cells'],
  ['table_cell', 'Table body cells'],
  ['table_caption', 'Table captions'],
  ['table_other', 'Table notes and other table text'],
  ['figure_caption', 'Figure captions'],
  ['figure_other', 'Other text in figures'],
  ['caption_other', 'Other captions'],
  ['math_text', 'Words inside math (\\text, \\intertext)'],
  ['bibliography', 'Bibliography (thebibliography)'],
  ['code', 'Code / verbatim'],
];
export const CAT_KEYS = CATEGORIES.map(([c]) => c);
export const CAT_LABEL = Object.fromEntries(CATEGORIES);
export const KINDS = [['word', 'Words'], ['number', 'Numbers'], ['formula', 'Formulas (each counts as one)']];
export const KIND_KEYS = KINDS.map(([k]) => k);
export const KIND_LABEL = Object.fromEntries(KINDS);
export const DEFAULT_EXCLUDED = new Set(['frontmatter', 'math_text', 'bibliography', 'code', 'formula']);
export const UNITS = {
  words: [0, 'words', 'Words'],
  chars: [1, 'characters', 'Characters'],
  chars_ws: [2, 'characters incl. spaces', 'Chars incl. spaces'],
};
export const SHORT_LABEL = {
  text: 'Body text', list: 'Lists', quote: 'Quotes', theorem: 'Theorems', heading: 'Headings', title: 'Title',
  frontmatter: 'Author etc.', abstract: 'Abstract', footnote: 'Footnotes', table_header: 'Header cells',
  table_cell: 'Body cells', table_caption: 'Captions', table_other: 'Notes', figure_caption: 'Fig. captions',
  figure_other: 'Fig. text', caption_other: 'Other captions', math_text: 'Math text', bibliography: 'Bibliography', code: 'Code',
};

export const GROUP_OF_CAT = {
  text: 'Text', abstract: 'Text', title: 'Text', list: 'Text', quote: 'Text', theorem: 'Text', frontmatter: 'Text',
  math_text: 'Other', table_header: 'Tables', heading: 'Head', figure_caption: 'Figs', figure_other: 'Figs',
  footnote: 'Notes', caption_other: 'Other', bibliography: 'Other', code: 'Other',
  table_cell: 'Tables', table_caption: 'Tables', table_other: 'Tables',
};
export const GROUPS = ['Text', 'Head', 'Tables', 'Figs', 'Notes', 'Other'];
export const OUT_GROUPS = [
  ['Text', new Set(['text', 'abstract', 'title', 'list', 'quote', 'theorem', 'frontmatter'])],
  ['Head', new Set(['heading'])],
  ['Figs', new Set(['figure_caption', 'figure_other'])],
  ['Notes', new Set(['footnote'])],
  ['Other', new Set(['caption_other', 'math_text', 'bibliography', 'code'])],
];
export const IN_GROUPS = [
  ['Header', new Set(['table_header'])],
  ['Cells', new Set(['table_cell'])],
  ['Capt', new Set(['table_caption', 'figure_caption', 'caption_other'])],
  ['Notes', null],
];

function groupSum(bycat, groups) {
  const out = {};
  const used = new Set();
  for (const [name, cats] of groups) {
    if (cats) {
      out[name] = [...cats].reduce((a, c) => a + (bycat[c] || 0), 0);
      for (const c of cats) used.add(c);
    }
  }
  for (const [name, cats] of groups) {
    if (!cats) out[name] = Object.entries(bycat).filter(([c]) => !used.has(c)).reduce((a, [, v]) => a + v, 0);
  }
  return out;
}

// ------------------------------------------------------------------ sectioning
const SECTION_LEVELS = {
  part: -1, addpart: -1, chapter: 0, addchap: 0, section: 1, addsec: 1,
  subsection: 2, subsubsection: 3, paragraph: 4, subparagraph: 5,
};
const ALWAYS_UNNUMBERED = new Set(['addpart', 'addchap', 'addsec']);
const LEVEL_NAMES = { '-1': 'part', 0: 'chapter', 1: 'section', 2: 'subsection', 3: 'subsubsection', 4: 'paragraph', 5: 'subparagraph' };

// ------------------------------------------------------------------ command signatures (see the Python original)
const TEXT_ARGS = { t: null, h: 'heading', c: 'caption', f: 'footnote', T: 'title', a: 'abstract', F: 'frontmatter' };
const CMD_SIGS = {};
const sig = (s, ...names) => { for (const n of names) CMD_SIGS[n] = s; };

sig('r', 'label', 'ref', 'pageref', 'eqref', 'autoref', 'Autoref', 'cref', 'Cref', 'vref', 'Vref', 'nameref', 'cpageref', 'Cpageref', 'labelcref', 'namecref', 'nocite', 'citenum', 'index', 'glossary', 'tnote', 'printglossary');
sig('oor', 'cite', 'citep', 'citet', 'citealp', 'citealt', 'citeauthor', 'citeyear', 'citeyearpar', 'parencite', 'Parencite', 'textcite', 'Textcite', 'autocite', 'Autocite', 'footcite', 'smartcite', 'fullcite', 'Citet', 'Citep', 'Citeauthor', 'supercite', 'cites', 'parencites', 'textcites');
sig('u', 'url', 'nolinkurl', 'path', 'doi');
sig('ut', 'href');
sig('ot', 'hyperref');
sig('rt', 'hyperlink', 'hypertarget');
sig('r', 'vspace', 'hspace', 'addvspace', 'phantom', 'hphantom', 'vphantom', 'stepcounter', 'refstepcounter', 'setstretch', 'linespread', 'theoremstyle', 'newlength', 'newif', 'usetikzlibrary', 'bibliographystyle', 'bibliography', 'graphicspath', 'hypersetup', 'geometry', 'pagestyle', 'thispagestyle', 'pagenumbering', 'lstset', 'sisetup', 'includeonly', 'excludecomment', 'includecomment', 'selectlanguage', 'color', 'pagecolor', 'hhline', 'Xhline', 'todo', 'lhead', 'chead', 'rhead', 'lfoot', 'cfoot', 'rfoot', 'ensuremath', 'setcitestyle', 'bibpunct', 'tikzset', 'pgfplotsset');
sig('orr', 'rule');
sig('rr', 'setlength', 'addtolength', 'settowidth', 'settoheight', 'setcounter', 'addtocounter', 'fontsize', 'DeclareMathOperator', 'colorlet', 'newglossaryentry', 'newrobustcmd');
sig('ro', 'newcounter');
sig('roor', 'newcommand', 'renewcommand', 'providecommand', 'DeclareRobustCommand');
sig('roorr', 'newenvironment', 'renewenvironment');
sig('roro', 'newtheorem');
sig('rrr', 'NewDocumentCommand', 'RenewDocumentCommand', 'ProvideDocumentCommand', 'definecolor', 'crefname', 'Crefname', 'specialrule');
sig('or', 'usepackage', 'RequirePackage', 'documentclass', 'addbibresource', 'captionsetup', 'setlist', 'includegraphics', 'includepdf', 'fancyhead', 'fancyfoot', 'setmainfont', 'setsansfont', 'setmonofont', 'babelprovide', 'bibitem', 'rowcolor', 'cellcolor', 'columncolor', 'arrayrulecolor', 'SetCell', 'SetRow', 'SetColumn', 'si', 'unit', 'lstinputlisting', 'inputminted', 'verbatiminput');
sig('orrr', 'rowcolors', 'newacronym');
sig('rorrrro', 'titleformat');
sig('rrrro', 'titlespacing');
sig('ort', 'foreignlanguage', 'rotatebox');
sig('rt', 'textcolor', 'colorbox', 'adjustbox');
sig('rrt', 'fcolorbox', 'resizebox', 'multicolumn');
sig('ooort', 'parbox');
sig('oot', 'makebox', 'framebox');
sig('root', 'raisebox');
sig('rot', 'scalebox');
sig('ororot', 'multirow');
sig('r', 'cline');
sig('opr', 'cmidrule');
sig('o', 'addlinespace', 'footnotemark', 'linebreak', 'pagebreak', 'nopagebreak');
sig('ot', 'makecell', 'thead', 'num', 'ang', 'shortstack');
sig('otr', 'SI', 'qty');
sig('ott', 'numrange');
sig('ottr', 'SIrange', 'qtyrange');
sig('of', 'footnote', 'footnotetext', 'marginpar', 'marginnote', 'sidenote');
sig('oc', 'caption', 'subcaption');
sig('oct', 'subcaptionbox');
sig('oT', 'title', 'subtitle');
sig('oF', 'author', 'affil', 'institute');
sig('F', 'date', 'thanks', 'affiliation', 'address', 'keywords', 'JEL', 'jel', 'dedication');
sig('u', 'email', 'orcid');
sig('a', 'abstract');
sig('O', 'item');

const CITE_CMDS = new Set(['cite', 'citep', 'citet', 'citealp', 'citealt', 'citeauthor', 'citeyear', 'citeyearpar', 'parencite', 'Parencite', 'textcite', 'Textcite', 'autocite', 'Autocite', 'footcite', 'smartcite', 'fullcite', 'Citet', 'Citep', 'Citeauthor', 'supercite', 'cites', 'parencites', 'textcites', 'citenum', 'nocite']);
const REF_CMDS = new Set(['ref', 'pageref', 'eqref', 'autoref', 'Autoref', 'cref', 'Cref', 'vref', 'Vref', 'nameref', 'cpageref', 'Cpageref', 'labelcref', 'namecref']);
const THEOREM_ENVS = new Set([
  ...['theorem', 'lemma', 'proposition', 'corollary', 'definition', 'remark', 'example', 'proof', 'assumption', 'conjecture', 'claim', 'hypothesis', 'axiom', 'fact', 'observation', 'exercise', 'problem', 'solution', 'notation', 'condition', 'property', 'question', 'result', 'case', 'step', 'note']
    .flatMap((n) => [n, `${n}*`]),
  'Theorem', 'Lemma', 'Proposition', 'Corollary', 'Definition', 'Remark', 'Example', 'Proof', 'Assumption', 'Hypothesis', 'thm', 'lem', 'prop', 'cor', 'defn', 'dfn', 'rem', 'rmk', 'ex', 'hyp', 'assum', 'conj',
]);
const THEOREM_DECLARERS = { newtheorem: '', declaretheorem: 'o', newmdtheoremenv: 'o', spnewtheorem: '', newtcbtheorem: 'o' };
const THEOREM_DECLARER_REST = { newtheorem: 'oro', declaretheorem: 'o', newmdtheoremenv: 'oro', spnewtheorem: 'ororr', newtcbtheorem: 'rrr' };
const MATH_TEXT_RE = /\\(text|textrm|textit|textbf|textsf|textup|textsc|textnormal|mbox|intertext|shortintertext)\s*\{/g;
const LONGTABLE_MARKS = /\\(midrule|endfirsthead|endhead)(?![A-Za-z])/;

const LETTER_CMDS = { ss: 'ß', o: 'ø', O: 'Ø', l: 'ł', L: 'Ł', i: 'ı', j: 'ȷ', ae: 'æ', AE: 'Æ', oe: 'œ', OE: 'Œ', aa: 'å', AA: 'Å', dh: 'ð', DH: 'Ð', th: 'þ', TH: 'Þ', ng: 'ŋ', NG: 'Ŋ' };
const ACCENT_LETTER_CMDS = new Set(['c', 'v', 'u', 'H', 'r', 'k', 'd', 'b', 't']);
const ACCENT_SYMBOLS = new Set([...'\'"`^~=.']);
const WORD_MACROS = { LaTeX: 'LaTeX', TeX: 'TeX', LaTeXe: 'LaTeX2e', BibTeX: 'BibTeX', XeTeX: 'XeTeX', XeLaTeX: 'XeLaTeX', LuaTeX: 'LuaTeX', LuaLaTeX: 'LuaLaTeX', pdfTeX: 'pdfTeX', pdfLaTeX: 'pdfLaTeX', ConTeXt: 'ConTeXt' };

// ------------------------------------------------------------------ environments
const ENVS = {};
const env = (kind, s, ...names) => { for (const n of names) ENVS[n] = [kind, s]; };
env('tabular', 'or', 'tabular', 'xtabular', 'tblr', 'talltblr');
env('tabular', 'ror', 'tabular*', 'tabularx', 'tabulary', 'xtabular*');
env('tabular', 'r', 'supertabular', 'mpsupertabular');
env('tabular', 'oro', 'NiceTabular');
env('tabular', 'roro', 'NiceTabular*');
env('longtable', 'or', 'longtable', 'longtable*', 'longtblr', 'xltabular');
env('table_float', 'o', 'table', 'table*', 'sidewaystable', 'sidewaystable*');
env('table_float', 'oror', 'wraptable');
env('table_float', 'oo', 'SCtable');
env('table_wrapper', 'or', 'subtable');
env('table_wrapper', 'o', 'threeparttable', 'threeparttablex');
env(null, 'o', 'tablenotes');
env('figure_float', 'o', 'figure', 'figure*', 'sidewaysfigure', 'sidewaysfigure*');
env('figure_float', 'oror', 'wrapfigure');
env('figure_float', 'or', 'subfigure');
env('figure_float', 'oo', 'SCfigure');
env('math', '', 'equation', 'equation*', 'align', 'align*', 'alignat', 'alignat*', 'flalign', 'flalign*', 'gather', 'gather*', 'multline', 'multline*', 'eqnarray', 'eqnarray*', 'displaymath', 'dmath', 'dmath*', 'dgroup', 'dgroup*', 'darray', 'IEEEeqnarray', 'IEEEeqnarray*', 'math');
env('verbatim', '', 'verbatim', 'verbatim*', 'spverbatim', 'alltt');
env('verbatim', 'o', 'Verbatim', 'Verbatim*', 'BVerbatim', 'LVerbatim', 'lstlisting', 'tcblisting');
env('verbatim', 'or', 'minted');
env('skip', '', 'comment', 'tikzpicture', 'pgfpicture', 'circuitikz', 'forest', 'pspicture', 'picture', 'filecontents', 'filecontents*', 'asy', 'dot2tex');
env('bib', 'r', 'thebibliography');
env('abstract', '', 'abstract');
env(null, 'ooor', 'minipage');
env(null, 'r', 'multicols', 'multicols*', 'adjustbox', 'spacing', 'otherlanguage', 'otherlanguage*');
env('list', 'o', 'itemize', 'enumerate', 'description', 'compactitem', 'compactenum', 'compactdesc', 'inparaenum', 'inparaitem', 'asparaenum', 'asparaitem', 'itemize*', 'enumerate*', 'description*', 'dinglist');
env('list', 'rr', 'list');
env('quote', '', 'quote', 'quotation', 'verse');
env('quote', 'oo', 'displayquote');
env(null, 'o', 'tcolorbox', 'mdframed');
const INLINE_MATH_ENVS = new Set(['math']);

// ------------------------------------------------------------------ words
// Python's \w is Unicode-aware: letters, numbers and "_". JavaScript needs the explicit classes.
const WORD_RE = /[\p{L}\p{N}](?:(?:[\p{L}\p{N}_'’&.@-]|(?<=\p{Nd}),(?=\p{Nd}))*[\p{L}\p{N}])?/gu;
const DASHES_RE = /-{2,}/g;
const IS_ALPHA = /\p{L}/u;
const cpLen = (s) => { let n = 0; for (const _ of s) n++; return n; }; // Python len(): code points

export function countWords(text) {
  return [...text.replace(DASHES_RE, ' ').matchAll(WORD_RE)].length;
}

const CHAR_NORMALISE = [['---', '—'], ['--', '–'], ['``', '“'], ["''", '”']];

/** {word: [count, chars, chars_with_spaces], number: [...]} for a piece of text. */
export function measure(text) {
  let words = 0;
  let numbers = 0;
  let numberChars = 0;
  for (const m of text.replace(DASHES_RE, ' ').matchAll(WORD_RE)) {
    const tok = m[0];
    if (IS_ALPHA.test(tok)) words += 1;
    else { numbers += 1; numberChars += cpLen(tok); }
  }
  let t = text;
  for (const [a, b] of CHAR_NORMALISE) t = t.split(a).join(b);
  t = t.replace(/\s+/g, ' ').trim();
  const charsWs = cpLen(t);
  const chars = charsWs - (t.split(' ').length - 1);
  return { word: [words, chars - numberChars, charsWs - numberChars], number: [numbers, numberChars, numberChars] };
}

const MATH_DROP = /\\(?:[,;:!> ]|quad|qquad|left|right|[bB]igg?[lr]?|displaystyle|textstyle|nonumber|notag|label\s*\{[^{}]*\}|tag\*?\s*\{[^{}]*\})(?![A-Za-z])/g;

export function formulaChars(src) {
  let s = src.replace(MATH_DROP, '');
  s = s.replace(/%.*/g, '');
  s = s.replace(/\\\\(\[[^\]]*\])?/g, '');
  s = s.replace(/\\[A-Za-z]+\*?|\\./g, '§');
  s = s.replace(/[{}&^_\s]/g, '');
  return cpLen(s);
}

const SPECIAL = /[\\{}$%&~\]]/g;
const CMD_RE = /[A-Za-z]+/y;
const DOC_BEGIN_RE = /\\begin\s*\{document\}/;
const DOC_END_RE = /\\end\s*\{document\}/;
const DOCCLASS_RE = /\\documentclass/;
const FI_RE = /\\fi(?![A-Za-z])/g;

export const stripComments = (text) => text.replace(/(?<!\\)%.*/g, '');

export function cleanInline(s, limit = null) {
  s = s.replace(/\\(label|footnote|thanks|index|cite\w*|ref|eqref|cref|Cref)\*?(\[[^\]]*\])*\{[^{}]*\}/g, '');
  s = s.replace(/\$([^$]*)\$/g, '$1');
  s = s.replace(/\\[A-Za-z]+\*?/g, ' ');
  s = s.replace(/\\(.)/g, '$1');
  s = s.split('{').join('').split('}').join('').split('~').join(' ');
  s = s.replace(/\s+/g, ' ').trim();
  if (limit && cpLen(s) > limit) s = [...s].slice(0, limit - 1).join('').trimEnd() + '…';
  return s;
}

function balancedFrom(s, i) {
  let depth = 0;
  let j = i;
  while (j < s.length) {
    const ch = s[j];
    if (ch === '\\') { j += 2; continue; }
    if (ch === '{') depth += 1;
    else if (ch === '}') { depth -= 1; if (depth === 0) return s.slice(i + 1, j); }
    j += 1;
  }
  return s.slice(i + 1);
}

function roman(n) {
  const vals = [[1000, 'M'], [900, 'CM'], [500, 'D'], [400, 'CD'], [100, 'C'], [90, 'XC'], [50, 'L'], [40, 'XL'], [10, 'X'], [9, 'IX'], [5, 'V'], [4, 'IV'], [1, 'I']];
  let out = '';
  for (const [v, s] of vals) while (n >= v) { out += s; n -= v; }
  return out;
}

function alpha(n) {
  let out = '';
  while (n > 0) { const r = (n - 1) % 26; n = Math.floor((n - 1) / 26); out = String.fromCharCode(65 + r) + out; }
  return out || '0';
}

const isAsciiAlpha = (c) => /^[A-Za-z]$/.test(c);
const isSpace = (c) => /^\s$/.test(c);

// ------------------------------------------------------------------ data structures
class Frame {
  constructor(type, { name = null, cat = null, tid = null, rest = '', float = null, isTab = false } = {}) {
    this.type = type; // "env", "group" or "bracket"
    this.name = name;
    this.cat = cat;
    this.tid = tid;
    this.rest = rest;
    this.float = float;
    this.isTab = isTab;
    this.rowHas = false;
    this.fid = null;
    this.inHeader = false;
    this.hdrRule = false;
    this.discard = false;
    this.hasEndhead = false;
  }
}

class Section {
  constructor(id, level, cmd, title, starred, appendix, parent) {
    Object.assign(this, { id, level, cmd, title, starred, appendix, parent });
    this.children = [];
    this.number = '';
    this.own = {};
    this.groups = {};
    this.inTables = 0;
    this.ownIn = {};
    this.ownOut = {};
    this.totIn = 0;
    this.totOut = 0;
    this.footnotes = 0;
    this.tables = 0;
    this.figures = 0;
    this.mathInline = 0;
    this.mathDisplay = 0;
    this.cites = 0;
    this.refs = 0;
    this.ownTotal = 0;
    this.total = 0;
    this.depth = 0;
  }
}

const inc = (obj, key, n = 1) => { obj[key] = (obj[key] || 0) + n; };

// ------------------------------------------------------------------ scanner
export class Scanner {
  /**
   * @param {string} mainPath   project-relative path of the main file
   * @param {(path: string) => string|null} readFile  returns a file's text, or null if missing
   */
  constructor(mainPath, readFile, { keepChunks = false } = {}) {
    this.path = mainPath;
    this.readFile = readFile;
    this.baseDir = mainPath.includes('/') ? mainPath.slice(0, mainPath.lastIndexOf('/')) : '';
    this.text = readFile(mainPath) ?? '';
    this.pos = 0;
    this.stop = false;
    this.files = [mainPath];
    this.missing = [];
    this.warnings = [];
    this.includeCounts = {};
    this.frames = [];
    const stripped = stripComments(this.text);
    this.inPreamble = DOCCLASS_RE.test(stripped) || DOC_BEGIN_RE.test(stripped);
    this.appendix = false;
    const root = new Section(0, -99, null, '(outside any section)', true, false, null);
    this.sections = [root];
    this.secStack = [root];
    this.curSec = 0;
    this.tables = [];
    this.figures = [];
    this.tally = new Map(); // "sid|cat|tid|fid|kind" -> [n, chars, chars+spaces]
    this.theoremEnvs = new Set(THEOREM_ENVS);
    this.docTitle = null;
    this.repeatedHead = false;
    this.keepChunks = keepChunks;
    this.chunks = [];
    this.buf = [];
    this.curKey = null;
    this.curTab = null;
    this.dirty = true;
    this.externalBib = false;
  }

  // ----- emission
  computeKey() {
    let cat = null; let tid = null; let fid = null; let tab = null;
    for (let i = this.frames.length - 1; i >= 0; i--) {
      const f = this.frames[i];
      if (cat === null && f.cat !== null) cat = f.cat;
      if (tid === null && f.tid !== null) tid = f.tid;
      if (fid === null && f.fid !== null) fid = f.fid;
      if (tab === null && f.isTab) tab = f;
    }
    if (cat === null) cat = 'text';
    if (this.inPreamble && cat !== 'title' && cat !== 'frontmatter') cat = null;
    if (cat === '__discard') cat = null;
    this.curTab = cat === 'table_cell' || cat === 'table_header' ? tab : null;
    return [this.curSec, cat, tid, fid];
  }

  emit(s) {
    if (!s) return;
    if (this.dirty) {
      const key = this.computeKey();
      if (!this.curKey || key.some((v, i) => v !== this.curKey[i])) {
        this.flush();
        this.curKey = key;
      }
      this.dirty = false;
    }
    if (this.curKey[1] === null) return;
    this.buf.push(s);
    if (this.curTab && !this.curTab.rowHas && s.trim()) this.curTab.rowHas = true;
  }

  tallyAdd(key, kind, vals) {
    const k = [...key, kind].map((v) => (v === null ? '' : v)).join('|');
    let t = this.tally.get(k);
    if (!t) { t = [0, 0, 0]; this.tally.set(k, t); }
    for (let i = 0; i < 3; i++) t[i] += vals[i];
  }

  flush() {
    if (this.buf.length && this.curKey && this.curKey[1]) {
      const text = this.buf.join('');
      const m = measure(text);
      for (const kind of ['word', 'number']) if (m[kind].some(Boolean)) this.tallyAdd(this.curKey, kind, m[kind]);
      if (this.keepChunks && text.trim()) this.chunks.push({ key: this.curKey, text, n: m.word[0] + m.number[0], kind: 'text' });
    }
    this.buf = [];
  }

  emitAs(text, cat) {
    this.push(new Frame('env', { name: '__forced', cat }));
    this.emit(text);
    this.frames.pop();
    this.dirty = true;
  }

  push(f) { this.frames.push(f); this.dirty = true; }

  warn(msg) { if (!this.warnings.includes(msg)) this.warnings.push(msg); }

  // ----- low-level reading
  wsEnd(p = null) {
    const t = this.text;
    p = p === null ? this.pos : p;
    let nl = 0;
    while (p < t.length) {
      const ch = t[p];
      if (ch === ' ' || ch === '\t' || ch === '\r') p += 1;
      else if (ch === '\n') { if (nl) break; nl += 1; p += 1; }
      else if (ch === '%') { const e = t.indexOf('\n', p); p = e < 0 ? t.length : e + 1; }
      else break;
    }
    return p;
  }

  skipBalanced(o = '{', c = '}', comments = true) {
    const t = this.text;
    const start = this.pos + 1;
    let p = start;
    let depth = 1;
    let bdepth = 0;
    const n = t.length;
    while (p < n) {
      const ch = t[p];
      if (ch === '\\') { p += 2; continue; }
      if (ch === '%' && comments) { const e = t.indexOf('\n', p); p = e < 0 ? n : e + 1; continue; }
      if (o === '{') {
        if (ch === '{') depth += 1;
        else if (ch === '}') { depth -= 1; if (depth === 0) { this.pos = p + 1; return t.slice(start, p); } }
      } else if (ch === '{') bdepth += 1;
      else if (ch === '}') bdepth -= 1;
      else if (ch === c && bdepth <= 0) { this.pos = p + 1; return t.slice(start, p); }
      p += 1;
    }
    this.pos = n;
    this.warn(`unbalanced '${o}' near end of input`);
    return t.slice(start);
  }

  matchCmd(p) {
    CMD_RE.lastIndex = p;
    const m = CMD_RE.exec(this.text);
    return m ? { name: m[0], end: p + m[0].length } : null;
  }

  skipToken() {
    this.pos = this.wsEnd();
    const t = this.text;
    if (this.pos >= t.length) return '';
    const ch = t[this.pos];
    if (ch === '{') return this.skipBalanced();
    if (ch === '\\') {
      const m = this.matchCmd(this.pos + 1);
      const e = m ? m.end : this.pos + 2;
      const tok = t.slice(this.pos, e);
      this.pos = e;
      return tok;
    }
    this.pos += 1;
    return ch;
  }

  readRawArg(comments = true) {
    this.pos = this.wsEnd();
    if (this.pos < this.text.length && this.text[this.pos] === '{') return this.skipBalanced('{', '}', comments);
    return this.skipToken();
  }

  parseArgs(s, captionCat = null) {
    const t = this.text;
    let i = 0;
    while (i < s.length) {
      const k = s[i];
      i += 1;
      const p = this.wsEnd();
      const nxt = p < t.length ? t[p] : '';
      if (k === 'o') {
        if (nxt === '[') { this.pos = p; this.skipBalanced('[', ']'); }
      } else if (k === 'p') {
        if (nxt === '(') { this.pos = p; this.skipBalanced('(', ')'); }
      } else if (k === 'r') {
        this.skipToken();
      } else if (k === 'u') {
        this.readRawArg(false);
      } else if (k === 'O') {
        if (nxt === '[') { this.pos = p + 1; this.push(new Frame('bracket', { rest: s.slice(i) })); return; }
      } else if (k in TEXT_ARGS) {
        let cat = TEXT_ARGS[k];
        if (cat === 'caption') cat = captionCat || this.captionCategory();
        if (nxt === '{') { this.pos = p + 1; this.push(new Frame('group', { cat, rest: s.slice(i) })); return; }
      }
    }
  }

  close(kind) {
    const top = this.frames[this.frames.length - 1];
    if (top && top.type === kind) {
      const f = this.frames.pop();
      this.dirty = true;
      if (f.rest) this.parseArgs(f.rest);
      return true;
    }
    return false;
  }

  // ----- context queries
  currentTid() { for (let i = this.frames.length - 1; i >= 0; i--) if (this.frames[i].tid !== null) return this.frames[i].tid; return null; }

  innermostFloatIsMain() {
    for (let i = this.frames.length - 1; i >= 0; i--) {
      const f = this.frames[i];
      if (f.float !== null) return f.fid !== null || f.tid !== null;
    }
    return true;
  }

  currentFid() { for (let i = this.frames.length - 1; i >= 0; i--) if (this.frames[i].fid !== null) return this.frames[i].fid; return null; }

  captionCategory() {
    for (let i = this.frames.length - 1; i >= 0; i--) {
      const f = this.frames[i];
      if (f.float === 'table') return 'table_caption';
      if (f.float === 'figure') return 'figure_caption';
    }
    return 'caption_other';
  }

  markCell() {
    for (let i = this.frames.length - 1; i >= 0; i--) {
      const f = this.frames[i];
      if (f.isTab) { f.rowHas = true; return; }
      if (f.type === 'env' || f.cat !== null) return;
    }
  }

  nearestTab() {
    for (let i = this.frames.length - 1; i >= 0; i--) {
      const f = this.frames[i];
      if (f.type === 'env') return f.isTab ? f : null;
      if (f.cat !== null) return null;
    }
    return null;
  }

  endHeader(f, discardNext = false) {
    f.inHeader = false;
    f.discard = discardNext;
    f.cat = discardNext ? '__discard' : 'table_cell';
    this.dirty = true;
  }

  rowEnd() {
    const f = this.nearestTab();
    if (!f) return;
    if (f.rowHas) {
      if (!f.discard) {
        this.tables[f.tid].rows += 1;
        if (f.inHeader) this.tables[f.tid].header_rows += 1;
      }
      f.rowHas = false;
      if (f.inHeader && !f.hdrRule) this.endHeader(f);
    }
  }

  newTable(kind) {
    const tb = { id: this.tables.length, kind, section: this.curSec, label: null, caption: null, rows: 0, header_rows: 0, tabulars: 0, words: {} };
    this.tables.push(tb);
    this.sections[this.curSec].tables += 1;
    return tb.id;
  }

  // ----- main loop
  run() {
    while (!this.stop) {
      const t = this.text;
      const p = this.pos;
      if (p >= t.length) break;
      const c = t[p];
      if (c === '\\') this.backslash();
      else if (c === '{') { this.pos += 1; this.push(new Frame('group')); }
      else if (c === '}') { this.pos += 1; if (!this.close('group')) this.warn("unmatched '}' ignored"); }
      else if (c === '$') this.dollar();
      else if (c === '%') {
        let e = t.indexOf('\n', p);
        if (e < 0) this.pos = t.length;
        else {
          e += 1;
          while (e < t.length && (t[e] === ' ' || t[e] === '\t')) e += 1;
          this.pos = e;
        }
      } else if (c === '&' || c === '~') { this.pos += 1; this.emit(' '); }
      else if (c === ']') { this.pos += 1; if (!this.close('bracket')) this.emit(']'); }
      else {
        SPECIAL.lastIndex = p;
        const m = SPECIAL.exec(t);
        const e = m ? m.index : t.length;
        this.emit(t.slice(p, e));
        this.pos = e;
      }
    }
    this.flush();
    for (const f of this.frames) if (f.isTab && f.rowHas && !f.discard) this.tables[f.tid].rows += 1;
    const envs = this.frames.filter((f) => f.type === 'env' && f.name !== '__forced').map((f) => f.name);
    if (envs.length) this.warn(`environment(s) never closed: ${envs.join(', ')}`);
  }

  backslash() {
    const t = this.text;
    let p = this.pos + 1;
    if (p >= t.length) { this.pos = p; return; }
    const c = t[p];
    if (isAsciiAlpha(c)) {
      const m = this.matchCmd(p);
      const name = m.name;
      p = m.end;
      const star = p < t.length && t[p] === '*';
      if (star) p += 1;
      this.pos = p;
      this.command(name, star);
    } else {
      this.pos = p + 1;
      this.symbol(c);
    }
  }

  symbol(c) {
    const t = this.text;
    if (c === '\\') {
      this.rowEnd();
      if (this.pos < t.length && t[this.pos] === '*') this.pos += 1;
      this.parseArgs('o');
      this.emit(' ');
    } else if ('%&#_'.includes(c)) this.emit(c);
    else if (ACCENT_SYMBOLS.has(c)) this.emit(this.readAccentArg());
    else if (c === '(') this.mathUntil('\\)', false);
    else if (c === '[') this.mathUntil('\\]', true);
    else if ('-@/)]'.includes(c)) { /* \- \@ \/ produce nothing */ }
    else this.emit(' ');
  }

  readAccentArg() {
    const t = this.text;
    let p = this.pos;
    while (p < t.length && (t[p] === ' ' || t[p] === '\t')) p += 1;
    this.pos = p;
    if (p >= t.length) return '';
    if (t[p] === '{') {
      let content = this.skipBalanced();
      content = content.replace(/\\([ij])(?![A-Za-z])/g, '$1');
      return content.replace(/\\[A-Za-z]+|[^\p{L}\p{N}_]/gu, '');
    }
    if (t[p] === '\\') {
      const m = this.matchCmd(p + 1);
      if (m) { this.pos = m.end; return m.name === 'i' || m.name === 'j' ? m.name : ''; }
      this.pos = p + 2;
      return '';
    }
    this.pos = p + 1;
    return t[p];
  }

  command(name, star) {
    const t = this.text;
    if (name === 'begin') { this.beginEnv(this.readRawArg(false).trim()); return; }
    if (name === 'end') { this.endEnv(this.readRawArg(false).trim()); return; }
    if (name in SECTION_LEVELS) { this.sectioning(name, star); return; }
    if (['input', 'include', 'subfile', 'subfileinclude'].includes(name)) { this.doInput(false); return; }
    if (['import', 'subimport', 'inputfrom', 'subinputfrom', 'includefrom', 'subincludefrom'].includes(name)) { this.doInput(true); return; }
    if (name in LETTER_CMDS) {
      this.emit(LETTER_CMDS[name]);
      let p = this.pos;
      while (p < t.length && (t[p] === ' ' || t[p] === '\t')) p += 1;
      if (t.startsWith('{}', p)) p += 2;
      this.pos = p;
      return;
    }
    if (ACCENT_LETTER_CMDS.has(name)) { this.emit(this.readAccentArg()); return; }
    if (name in WORD_MACROS) { this.emit(` ${WORD_MACROS[name]} `); return; }

    this.emit(' ');

    if (name === 'verb') {
      if (this.pos < t.length && !isSpace(t[this.pos])) {
        const d = t[this.pos];
        let e = t.indexOf(d, this.pos + 1);
        if (e < 0) e = t.length;
        this.emitAs(t.slice(this.pos + 1, e), 'code');
        this.pos = e + 1;
      }
      return;
    }
    if (name === 'lstinline' || name === 'mintinline') {
      this.parseArgs('o');
      if (name === 'mintinline') this.skipToken();
      const p = this.pos;
      if (p < t.length && t[p] === '{') this.emitAs(this.skipBalanced('{', '}', false), 'code');
      else if (p < t.length) {
        const d = t[p];
        let e = t.indexOf(d, p + 1);
        if (e < 0) e = t.length;
        this.emitAs(t.slice(p + 1, e), 'code');
        this.pos = e + 1;
      }
      return;
    }
    if (['def', 'gdef', 'edef', 'xdef'].includes(name)) {
      this.skipToken();
      const b = t.indexOf('{', this.pos);
      if (b >= 0) { this.pos = b; this.skipBalanced(); }
      return;
    }
    if (name === 'let') {
      this.skipToken();
      const p = this.wsEnd();
      if (p < t.length && t[p] === '=') this.pos = p + 1;
      this.skipToken();
      return;
    }
    if (name === 'iffalse') {
      FI_RE.lastIndex = this.pos;
      const m = FI_RE.exec(t);
      this.pos = m ? m.index + m[0].length : t.length;
      return;
    }
    if (name === 'appendix') { this.appendix = true; return; }
    if (name === 'printbibliography' || name === 'bibliography') this.externalBib = true;
    if (name === 'tabularnewline') { this.rowEnd(); return; }
    if (name === 'ensuremath') {
      const arg = this.readRawArg();
      this.countMath(false, arg);
      this.mathWords(arg);
      return;
    }
    if (name === 'midrule' || name === 'endfirsthead' || name === 'endhead') {
      const f = this.nearestTab();
      if (f) {
        if (name === 'endfirsthead') {
          if (f.rowHas && f.inHeader) {
            this.tables[f.tid].rows += 1;
            this.tables[f.tid].header_rows += 1;
            f.rowHas = false;
          }
          this.endHeader(f, f.hasEndhead);
          this.repeatedHead = this.repeatedHead || f.hasEndhead;
        } else if (name === 'endhead') {
          if (f.discard) { f.rowHas = false; this.endHeader(f); }
          else if (f.inHeader) {
            if (f.rowHas) {
              this.tables[f.tid].rows += 1;
              this.tables[f.tid].header_rows += 1;
              f.rowHas = false;
            }
            this.endHeader(f);
          }
        } else if (f.inHeader && f.hdrRule) this.endHeader(f);
      }
      if (name === 'midrule') this.parseArgs('p');
      return;
    }
    if (CITE_CMDS.has(name)) {
      this.parseArgs('oo');
      const keys = this.readRawArg(false);
      if (!this.inPreamble) this.sections[this.curSec].cites += keys.split(',').filter((k) => k.trim()).length;
      return;
    }
    if (REF_CMDS.has(name)) {
      const keys = this.readRawArg(false);
      if (!this.inPreamble) this.sections[this.curSec].refs += keys.split(',').filter((k) => k.trim()).length;
      return;
    }
    if (name in THEOREM_DECLARERS) {
      this.parseArgs(THEOREM_DECLARERS[name]);
      const envName = this.readRawArg(false).trim();
      if (envName) this.theoremEnvs.add(envName);
      this.parseArgs(THEOREM_DECLARER_REST[name]);
      return;
    }
    if (name === 'title' && this.docTitle === null) this.docTitle = this.peekTextArg();
    if (name === 'label') {
      const lbl = this.readRawArg(false).trim();
      const tid = this.currentTid();
      const fid = this.currentFid();
      if (tid !== null && this.captionCategory() === 'table_caption') {
        if (this.tables[tid].label === null) this.tables[tid].label = lbl;
      } else if (fid !== null) {
        if (this.figures[fid].label === null) this.figures[fid].label = lbl;
      } else if (tid !== null && this.tables[tid].label === null) this.tables[tid].label = lbl;
      return;
    }
    if (name === 'caption' || name === 'subcaption' || name === 'captionof') {
      let capCat = null;
      if (name === 'captionof') {
        const kind = this.readRawArg().trim();
        capCat = kind.startsWith('table') ? 'table_caption' : kind.startsWith('figure') ? 'figure_caption' : 'caption_other';
      }
      const kind = capCat || this.captionCategory();
      const tid = this.currentTid();
      const fid = this.currentFid();
      if (kind === 'table_caption' && tid !== null && this.tables[tid].caption === null) {
        this.tables[tid].caption = this.peekTextArg();
      } else if (kind === 'figure_caption' && fid !== null && name !== 'subcaption'
        && this.figures[fid].caption === null && this.innermostFloatIsMain()) {
        this.figures[fid].caption = this.peekTextArg();
      }
      this.parseArgs('oc', capCat);
      return;
    }
    if (name === 'footnote' && !this.inPreamble) this.sections[this.curSec].footnotes += 1;
    const s = CMD_SIGS[name];
    if (s) this.parseArgs(s);
  }

  peekTextArg() {
    const save = this.pos;
    let p = this.wsEnd();
    if (p < this.text.length && this.text[p] === '[') {
      this.pos = p;
      this.skipBalanced('[', ']');
      p = this.wsEnd();
    }
    let title = '';
    if (p < this.text.length && this.text[p] === '{') {
      this.pos = p;
      title = cleanInline(this.skipBalanced());
    }
    this.pos = save;
    return title;
  }

  // ----- maths
  countMath(display, content = '') {
    if (this.inPreamble) return;
    const sec = this.sections[this.curSec];
    if (display) sec.mathDisplay += 1; else sec.mathInline += 1;
    this.markCell();
    const saveTab = this.curTab;
    const key = this.computeKey();
    this.curTab = saveTab;
    if (key[1] === null) return;
    const n = formulaChars(content);
    this.tallyAdd(key, 'formula', [1, n, n]);
    if (this.keepChunks) this.chunks.push({ key, text: content.replace(/\s+/g, ' ').trim(), n: 1, kind: 'formula' });
  }

  findMathEnd(p, closer, inlineDollar = false) {
    const t = this.text;
    const n = t.length;
    while (p < n) {
      if (t.startsWith(closer, p)) return p + closer.length;
      const ch = t[p];
      if (ch === '\\') p += 2;
      else if (ch === '%') { const e = t.indexOf('\n', p); p = e < 0 ? n : e + 1; }
      else if (ch === '\n' && inlineDollar && /^\n[ \t]*\n/.test(t.slice(p, p + 50))) {
        this.warn("inline math '$' not closed before a paragraph break");
        return p;
      } else p += 1;
    }
    this.warn(`math not closed (expected ${closer})`);
    return n;
  }

  dollar() {
    const p = this.pos;
    let content;
    if (this.text.startsWith('$$', p)) {
      this.pos = this.findMathEnd(p + 2, '$$');
      content = this.text.slice(p + 2, this.pos - 2);
      this.countMath(true, content);
    } else {
      this.pos = this.findMathEnd(p + 1, '$', true);
      content = this.text.slice(p + 1, this.pos - 1);
      this.countMath(false, content);
    }
    this.mathWords(content);
  }

  mathUntil(closer, display) {
    const start = this.pos;
    this.pos = this.findMathEnd(this.pos, closer);
    const content = this.text.slice(start, this.pos - closer.length);
    this.countMath(display, content);
    this.mathWords(content);
  }

  skipEnvRaw(name, nest = true) {
    const t = this.text;
    const pat = new RegExp(`\\\\(begin|end)\\s*\\{${name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\}`, 'g');
    let depth = 1;
    let p = this.pos;
    const start = this.pos;
    for (;;) {
      pat.lastIndex = p;
      const m = pat.exec(t);
      if (!m) {
        this.warn(`\\begin{${name}} never closed`);
        this.pos = t.length;
        return t.slice(start);
      }
      if (m[1] === 'begin' && nest) depth += 1;
      else if (m[1] === 'end') depth -= 1;
      if (depth === 0) { this.pos = m.index + m[0].length; return t.slice(start, m.index); }
      p = m.index + m[0].length;
    }
  }

  peekEnvBody(name) {
    const save = this.pos;
    try { return this.skipEnvRaw(name); } finally { this.pos = save; }
  }

  mathWords(content) {
    MATH_TEXT_RE.lastIndex = 0;
    for (const m of content.matchAll(MATH_TEXT_RE)) {
      const inner = balancedFrom(content, m.index + m[0].length - 1);
      if (inner.trim()) this.emitAs(` ${cleanInline(inner)} `, 'math_text');
    }
    this.emit(' ');
  }

  // ----- environments
  beginEnv(name) {
    if (name === 'document') { this.inPreamble = false; this.dirty = true; return; }
    let [kind, s] = ENVS[name] || [null, ''];
    if (kind === 'math') {
      const content = this.skipEnvRaw(name);
      this.countMath(!INLINE_MATH_ENVS.has(name), content);
      this.mathWords(content);
      return;
    }
    if (kind === 'verbatim') {
      if (s) this.parseArgs(s);
      this.emitAs(this.skipEnvRaw(name, false), 'code');
      return;
    }
    if (kind === 'skip') { this.skipEnvRaw(name); this.emit(' '); return; }
    const f = new Frame('env', { name });
    const sec = this.sections[this.curSec];
    if (kind === null && this.theoremEnvs.has(name)) kind = 'theorem';
    if ((kind === 'tabular' || kind === 'longtable') && this.frames.some((fr) => fr.isTab)) kind = null;
    if (kind === 'tabular' || kind === 'longtable') {
      f.isTab = true;
      f.inHeader = true;
      f.cat = 'table_header';
      const body = this.peekEnvBody(name);
      f.hdrRule = LONGTABLE_MARKS.test(body);
      f.hasEndhead = /\\endhead(?![A-Za-z])/.test(body);
      let tid = this.currentTid();
      if (tid === null) tid = this.newTable(kind);
      f.tid = tid;
      this.tables[tid].tabulars += 1;
      if (kind === 'longtable') f.float = 'table';
    } else if (kind === 'table_float' || (kind === 'table_wrapper' && this.currentTid() === null)) {
      f.tid = this.newTable('table float');
      f.cat = 'table_other';
      f.float = 'table';
    } else if (kind === 'figure_float') {
      f.cat = 'figure_other';
      let outer = null;
      for (let i = this.frames.length - 1; i >= 0; i--) if (this.frames[i].fid !== null) { outer = this.frames[i]; break; }
      if (!outer) {
        sec.figures += 1;
        const fig = { id: this.figures.length, section: this.curSec, label: null, caption: null, subfigures: 0, words: {} };
        this.figures.push(fig);
        f.fid = fig.id;
      } else this.figures[outer.fid].subfigures += 1;
      f.float = 'figure';
    } else if (kind === 'list' || kind === 'quote' || kind === 'theorem') f.cat = kind;
    else if (kind === 'bib') f.cat = 'bibliography';
    else if (kind === 'abstract') f.cat = 'abstract';
    this.push(f);
    if (s) this.parseArgs(s);
  }

  endEnv(name) {
    if (name === 'document') { this.stop = true; return; }
    let i = this.frames.length - 1;
    for (; i >= 0; i--) if (this.frames[i].type === 'env' && this.frames[i].name === name) break;
    if (i < 0) { this.warn(`\\end{${name}} without matching \\begin`); return; }
    let poppedGroups = 0;
    while (this.frames.length > i) {
      const f = this.frames.pop();
      if (f.type !== 'env') poppedGroups += 1;
      if (f.isTab && f.rowHas && !f.discard) {
        this.tables[f.tid].rows += 1;
        if (f.inHeader) this.tables[f.tid].header_rows += 1;
      }
    }
    if (poppedGroups) this.warn(`unclosed brace group(s) inside ${name} environment`);
    this.dirty = true;
    this.emit(' ');
  }

  // ----- sectioning
  sectioning(name, star) {
    if (this.inPreamble) { this.parseArgs('or'); return; }
    const level = SECTION_LEVELS[name];
    const title = this.peekTextArg();
    while (this.secStack[this.secStack.length - 1].level >= level) this.secStack.pop();
    const parent = this.secStack[this.secStack.length - 1];
    const sec = new Section(this.sections.length, level, name, title, star || ALWAYS_UNNUMBERED.has(name), this.appendix, parent.id);
    sec.depth = parent.depth + 1;
    parent.children.push(sec.id);
    this.sections.push(sec);
    this.secStack.push(sec);
    this.curSec = sec.id;
    this.dirty = true;
    this.parseArgs('oh');
  }

  // ----- file inclusion
  resolve(arg) {
    const norm = (p) => {
      const out = [];
      for (const seg of p.split('/')) {
        if (!seg || seg === '.') continue;
        if (seg === '..') { if (!out.length) return null; out.pop(); } else out.push(seg);
      }
      return out.join('/');
    };
    const bases = [...new Set([this.baseDir, ''])];
    for (const base of bases) {
      for (const cand of [arg, `${arg}.tex`]) {
        const p = norm(base ? `${base}/${cand}` : cand);
        if (p && this.readFile(p) !== null) return p;
      }
    }
    return null;
  }

  doInput(importMode) {
    const t = this.text;
    let arg;
    if (importMode) {
      const d = this.readRawArg(false).trim();
      const f = this.readRawArg(false).trim();
      arg = d ? `${d.replace(/\/+$/, '')}/${f}` : f;
    } else {
      const p = this.wsEnd();
      if (p < t.length && t[p] === '{') {
        this.pos = p;
        arg = this.skipBalanced('{', '}', false);
      } else {
        const m = /[^\s{}%\\]+/y;
        m.lastIndex = p;
        const r = m.exec(t);
        if (!r) return;
        arg = r[0];
        this.pos = p + r[0].length;
      }
    }
    arg = arg.trim();
    const path = this.resolve(arg);
    if (!path) {
      if (!this.missing.includes(arg)) this.missing.push(arg);
      this.warn(`included file not found: ${arg}`);
      return;
    }
    this.includeCounts[path] = (this.includeCounts[path] || 0) + 1;
    if (this.includeCounts[path] > 50) { this.warn(`stopped recursive inclusion of ${arg}`); return; }
    let content = this.readFile(path) ?? '';
    if (DOCCLASS_RE.test(stripComments(content))) {
      const m1 = DOC_BEGIN_RE.exec(content);
      if (m1) {
        const after = m1.index + m1[0].length;
        const m2 = DOC_END_RE.exec(content.slice(after));
        content = content.slice(after, m2 ? after + m2.index : content.length);
      }
    }
    this.text = t.slice(0, this.pos) + content + '\n' + t.slice(this.pos);
    if (!this.files.includes(path)) this.files.push(path);
  }
}

// ------------------------------------------------------------------ aggregation
function numberSections(sections) {
  const real = sections.slice(1);
  const numbered = real.map((s) => s.level).filter((l) => l >= 0 && l <= 3);
  const top = numbered.length ? Math.min(...numbered) : null;
  const counters = {};
  let part = 0;
  let inApp = false;
  for (const s of real) {
    if (s.level === -1) {
      if (!s.starred) { part += 1; s.number = `Part ${roman(part)}`; }
      continue;
    }
    if (s.appendix && !inApp) {
      inApp = true;
      for (let lv = 0; lv < 6; lv++) counters[lv] = 0;
    }
    if (s.starred || s.level > 3 || top === null) continue;
    counters[s.level] = (counters[s.level] || 0) + 1;
    for (let lv = s.level + 1; lv < 6; lv++) counters[lv] = 0;
    const parts = [];
    for (let lv = top; lv <= s.level; lv++) {
      const v = counters[lv] || 0;
      parts.push(inApp && lv === top ? alpha(v) : String(v));
    }
    s.number = parts.join('.');
  }
}

export function scan(mainPath, readFile, opts = {}) {
  const sc = new Scanner(mainPath, readFile, opts);
  sc.run();
  numberSections(sc.sections);
  return sc;
}

/** Parse "footnotes,captions" style lists, with the same group names as the command-line tool. */
export const CATEGORY_ALIASES = {
  tables: ['table_header', 'table_cell', 'table_caption', 'table_other'],
  lists: ['list'], quotes: ['quote'], theorems: ['theorem'], author: ['frontmatter'], math: ['math_text'],
  all: [...CAT_KEYS, 'word', 'number', 'formula'], words: ['word'], numbers: ['number'], formulas: ['formula'],
  equations: ['formula'], figures: ['figure_caption', 'figure_other'], captions: ['table_caption', 'figure_caption', 'caption_other'],
  footnotes: ['footnote'], notes: ['footnote'], headings: ['heading'], bib: ['bibliography'], verbatim: ['code'],
};

export function parseCats(spec) {
  const out = new Set();
  for (const raw of String(spec || '').split(',')) {
    const c = raw.trim();
    if (!c) continue;
    if (CATEGORY_ALIASES[c]) CATEGORY_ALIASES[c].forEach((x) => out.add(x));
    else if (CAT_LABEL[c] || KIND_LABEL[c]) out.add(c);
  }
  return out;
}

/**
 * Count a project. Returns the same report structure as `latexwc --format json`.
 * @param {object} o  { mainPath, readFile, excluded: Set, unit, keepChunks, fileInfo: (path) => {bytes, lines, modified} }
 */
export function analyse({ mainPath, readFile, excluded = DEFAULT_EXCLUDED, unit = 'words', keepChunks = false, fileInfo = null }) {
  const sc = scan(mainPath, readFile, { keepChunks });
  const secs = sc.sections;
  const counted = CAT_KEYS.filter((c) => !excluded.has(c));
  const countedSet = new Set(counted);
  const kindsCounted = KIND_KEYS.filter((k) => !excluded.has(k));
  const kindsSet = new Set(kindsCounted);
  const ui = UNITS[unit][0];
  const byKind = {};
  const catKind = Object.fromEntries(CAT_KEYS.map((c) => [c, {}]));
  for (const s of secs) { s.kind = {}; s.kindIn = {}; }

  const byCat = {};
  let total = 0;
  const cross = { true: { true: 0, false: 0 }, false: { true: 0, false: 0 } };
  let appendixWords = 0;
  const byCatIn = {};
  for (const [k, vals] of sc.tally) {
    const [sidS, cat, tidS, fidS, kind] = k.split('|');
    const sid = Number(sidS);
    const tid = tidS === '' ? null : Number(tidS);
    const fid = fidS === '' ? null : Number(fidS);
    const n = vals[ui];
    if (!n) continue;
    const s = secs[sid];
    inc(catKind[cat], kind, n);
    if (countedSet.has(cat)) {
      inc(byKind, kind, n);
      inc(s.kind, kind, n);
      if (tid !== null) inc(s.kindIn, kind, n);
    }
    if (!kindsSet.has(kind)) continue;
    inc(s.own, cat, n);
    inc(byCat, cat, n);
    if (tid !== null) { inc(sc.tables[tid].words, cat, n); inc(byCatIn, cat, n); }
    if (fid !== null) inc(sc.figures[fid].words, cat, n);
    if (countedSet.has(cat)) {
      total += n;
      s.ownTotal += n;
      inc(s.groups, tid !== null ? 'Tables' : GROUP_OF_CAT[cat], n);
      if (tid !== null) { s.inTables += n; inc(s.ownIn, cat, n); } else inc(s.ownOut, cat, n);
      cross[sid !== 0][tid !== null] += n;
      if (s.appendix) appendixWords += n;
    }
  }

  for (const s of secs) { s.total = s.ownTotal; s.totIn = s.inTables; s.totOut = s.ownTotal - s.inTables; }
  for (const s of secs.slice(1).reverse()) {
    if (s.parent) {
      const p = secs[s.parent];
      p.total += s.total; p.totIn += s.totIn; p.totOut += s.totOut;
    }
  }

  const ownVec = (s) => {
    const v = { total: s.ownTotal, in_tables: s.inTables, outside_tables: s.ownTotal - s.inTables };
    for (const [g, val] of Object.entries(groupSum(s.ownOut, OUT_GROUPS))) v[`out:${g}`] = val;
    for (const [g, val] of Object.entries(groupSum(s.ownIn, IN_GROUPS))) v[`in:${g}`] = val;
    for (const k of KIND_KEYS) v[`kind:${k}`] = s.kind[k] || 0;
    return v;
  };
  const ownVecs = secs.map(ownVec);
  const inclVecs = ownVecs.map((v) => ({ ...v }));
  for (const s of secs.slice(1).reverse()) {
    if (s.parent) {
      const pv = inclVecs[s.parent];
      for (const [k, val] of Object.entries(inclVecs[s.id])) pv[k] += val;
    }
  }
  const running = Object.fromEntries(Object.keys(ownVecs[0]).map((k) => [k, 0]));
  const runInfo = [];
  for (const s of secs) {
    const before = { ...running };
    const endOwn = {};
    const endIncl = {};
    for (const k of Object.keys(before)) {
      endOwn[k] = before[k] + ownVecs[s.id][k];
      endIncl[k] = before[k] + inclVecs[s.id][k];
    }
    for (const k of Object.keys(running)) running[k] += ownVecs[s.id][k];
    runInfo.push({ start: before.total + 1, before, end_own: endOwn, end_incl: endIncl });
  }

  const levelCounts = {};
  for (const s of secs.slice(1)) inc(levelCounts, LEVEL_NAMES[s.level] ?? String(s.level));
  const headings = {};
  for (const s of secs.slice(1)) {
    const lv = LEVEL_NAMES[s.level] ?? String(s.level);
    if (!headings[lv]) headings[lv] = { level: lv, headings: 0, words: 0 };
    headings[lv].headings += 1;
    headings[lv].words += s.own.heading || 0;
  }
  const headingsByLevel = ['part', 'chapter', 'section', 'subsection', 'subsubsection', 'paragraph', 'subparagraph']
    .filter((k) => headings[k]).map((k) => headings[k]);

  const secLabel = (s) => (s.id ? (s.number ? `${s.number} ` : '') + s.title : s.title);
  const catSections = Object.fromEntries(CAT_KEYS.map((c) => [c, []]));
  for (const s of secs) {
    for (const c of CAT_KEYS) {
      const i = s.ownIn[c] || 0;
      const o = s.ownOut[c] || 0;
      if (!countedSet.has(c)) {
        const totAll = s.own[c] || 0;
        if (totAll) catSections[c].push({ section_id: s.id, outside_tables: null, in_tables: null, words: totAll, section: secLabel(s) });
        continue;
      }
      if (i || o) catSections[c].push({ section_id: s.id, outside_tables: o, in_tables: i, words: i + o, section: secLabel(s) });
    }
  }

  const inSections = cross.true.true + cross.true.false;
  const inTables = cross.true.true + cross.false.true;
  const countedOnly = (words) => Object.entries(words).filter(([c]) => countedSet.has(c)).reduce((a, [, v]) => a + v, 0);
  const nonzero = (words) => Object.fromEntries(CAT_KEYS.filter((c) => words[c]).map((c) => [c, words[c]]));

  const result = {
    tool: `latexwc ${VERSION} (RooTeX)`,
    generated: new Date().toISOString(),
    file: mainPath,
    document_title: sc.docTitle,
    files_read: sc.files,
    file_fingerprints: sc.files.map((f) => {
      const text = readFile(f) ?? '';
      const data = Buffer.from(text, 'utf8');
      return {
        file: f,
        bytes: data.length,
        lines: (text.match(/\n/g) || []).length + (text && !text.endsWith('\n') ? 1 : 0),
        modified: fileInfo?.(f)?.modified ?? null,
        sha256: crypto.createHash('sha256').update(data).digest('hex'),
      };
    }),
    missing_files: sc.missing,
    unit,
    unit_label: UNITS[unit][1],
    counted_categories: counted,
    excluded_categories: CAT_KEYS.filter((c) => excluded.has(c)),
    counted_kinds: kindsCounted,
    excluded_kinds: KIND_KEYS.filter((k) => excluded.has(k)),
    total_words: total,
    by_kind: Object.fromEntries(KIND_KEYS.map((k) => [k, byKind[k] || 0])),
    by_category_kind: Object.fromEntries(CAT_KEYS.map((c) => [c, Object.fromEntries(KIND_KEYS.map((k) => [k, catKind[c][k] || 0]))])),
    by_category: Object.fromEntries(CAT_KEYS.map((c) => [c, byCat[c] || 0])),
    by_category_location: Object.fromEntries(CAT_KEYS.map((c) => [c, { in_tables: byCatIn[c] || 0, outside_tables: (byCat[c] || 0) - (byCatIn[c] || 0) }])),
    where_each_category_is: catSections,
    headings_by_level: headingsByLevel,
    location: {
      in_sections: inSections,
      outside_sections: total - inSections,
      in_tables: inTables,
      outside_tables: total - inTables,
      crosstab: {
        in_sections: { in_tables: cross.true.true, outside_tables: cross.true.false },
        outside_sections: { in_tables: cross.false.true, outside_tables: cross.false.false },
      },
      has_appendix: secs.slice(1).some((s) => s.appendix) || sc.appendix,
      main_matter: total - appendixWords,
      appendix: appendixWords,
    },
    counts: {
      sections_by_level: levelCounts,
      tables: sc.tables.length,
      figures: secs.reduce((a, s) => a + s.figures, 0),
      footnotes: secs.reduce((a, s) => a + s.footnotes, 0),
      math_inline: secs.reduce((a, s) => a + s.mathInline, 0),
      math_display: secs.reduce((a, s) => a + s.mathDisplay, 0),
      citations: secs.reduce((a, s) => a + s.cites, 0),
      cross_references: secs.reduce((a, s) => a + s.refs, 0),
    },
    external_bibliography: sc.externalBib,
    sections: secs.map((s) => ({
      id: s.id,
      parent: s.parent,
      depth: s.depth,
      level: LEVEL_NAMES[s.level] ?? 'root',
      number: s.number,
      title: s.title,
      label: secLabel(s),
      starred: s.id ? s.starred : null,
      appendix: s.appendix,
      words_total_incl_subsections: s.total,
      words_own: s.ownTotal,
      own_by_group: Object.fromEntries(GROUPS.map((g) => [g, s.groups[g] || 0])),
      own_by_category: Object.fromEntries(CAT_KEYS.map((c) => [c, s.own[c] || 0])),
      words_in_tables_incl_subsections: s.totIn,
      words_outside_tables_incl_subsections: s.totOut,
      own_words_in_tables: s.inTables,
      own_words_outside_tables: s.ownTotal - s.inTables,
      own_in_tables_by_category: nonzero(s.ownIn),
      own_outside_tables_by_category: nonzero(s.ownOut),
      own_in_tables_by_group: groupSum(s.ownIn, IN_GROUPS),
      own_outside_tables_by_group: groupSum(s.ownOut, OUT_GROUPS),
      footnotes: s.footnotes,
      tables: s.tables,
      figures: s.figures,
      math_inline: s.mathInline,
      math_display: s.mathDisplay,
      citations: s.cites,
      cross_references: s.refs,
      own_by_kind: Object.fromEntries(KIND_KEYS.map((k) => [k, s.kind[k] || 0])),
      own_in_tables_by_kind: Object.fromEntries(KIND_KEYS.map((k) => [k, s.kindIn[k] || 0])),
      incl_by_kind: Object.fromEntries(KIND_KEYS.map((k) => [k, inclVecs[s.id][`kind:${k}`]])),
      running: runInfo[s.id],
    })),
    tables: sc.tables.map((tb) => ({
      id: tb.id + 1, kind: tb.kind, section_id: tb.section, section: secLabel(secs[tb.section]), label: tb.label,
      caption: tb.caption, rows: tb.rows, header_rows: tb.header_rows, tabulars: tb.tabulars,
      words_total: countedOnly(tb.words), words_by_category: nonzero(tb.words),
    })),
    figures: sc.figures.map((fg) => ({
      id: fg.id + 1, section_id: fg.section, section: secLabel(secs[fg.section]), label: fg.label, caption: fg.caption,
      subfigures: fg.subfigures, words_total: countedOnly(fg.words), words_by_category: nonzero(fg.words),
    })),
    warnings: sc.warnings.concat(sc.repeatedHead ? ['Repeated longtable headers (between \\endfirsthead and \\endhead) are not counted, as they duplicate the first header.'] : []),
  };
  if (keepChunks) {
    result.chunks = sc.chunks.map(({ key: [sid, cat, tid], text, n, kind }) => {
      const m = kind === 'formula' ? null : measure(text);
      return {
        section_id: sid, section: sid ? secLabel(secs[sid]) : '[outside]', category: cat, table: tid === null ? null : tid + 1,
        kind, words: m ? m.word[0] : 0, numbers: m ? m.number[0] : 0, chars: m ? m.word[1] + m.number[1] : formulaChars(text),
        counted: countedSet.has(cat) && (kind === 'formula' ? kindsSet.has('formula') : true),
        text: text.replace(/\s+/g, ' ').trim(),
      };
    });
  }
  return result;
}

/** CSV export with the same columns as `latexwc --format csv`. */
export function renderCsv(r) {
  const esc = (v) => {
    const s = v === null || v === undefined ? '' : String(v);
    return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const rows = [[
    'file', 'unit', 'section_id', 'parent_id', 'depth', 'level', 'number', 'title', 'appendix',
    'total_incl_subsections', 'own', 'own_in_tables', 'own_from', 'own_to', 'section_ends_at',
    'running_in_tables_at_end', 'running_outside_tables_at_end',
    ...KIND_KEYS.map((k) => `own_${k}s`), ...KIND_KEYS.map((k) => `running_${k}s_at_end`),
    ...GROUPS.map((g) => `own_${g.toLowerCase()}`), ...CAT_KEYS.map((c) => `cat_${c}`),
    'footnotes', 'tables', 'figures', 'math_inline', 'math_display',
  ]];
  for (const s of r.sections) {
    const ru = s.running;
    rows.push([
      r.file, r.unit, s.id, s.parent ?? '', s.depth, s.level, s.number, s.title, Number(s.appendix),
      s.words_total_incl_subsections, s.words_own, s.own_words_in_tables, s.words_own ? ru.start : '',
      ru.end_own.total, ru.end_incl.total, ru.end_incl.in_tables, ru.end_incl.outside_tables,
      ...KIND_KEYS.map((k) => s.own_by_kind[k]), ...KIND_KEYS.map((k) => ru.end_incl[`kind:${k}`]),
      ...GROUPS.map((g) => s.own_by_group[g]), ...CAT_KEYS.map((c) => s.own_by_category[c]),
      s.footnotes, s.tables, s.figures, s.math_inline, s.math_display,
    ]);
  }
  return rows.map((r2) => r2.map(esc).join(',')).join('\r\n') + '\r\n';
}
