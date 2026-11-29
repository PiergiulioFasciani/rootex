// Grammar and style checking with LanguageTool (through the RooTeX server).
//
// Each paragraph of prose is sent as a LanguageTool "annotation": LaTeX is marked as markup,
// with a stand-in for what it prints (maths → "X", citations → "[1]", references → "1"), so
// LanguageTool checks the sentence as a reader sees it, while the offsets it returns still
// point into the source.
import { StateEffect } from '@codemirror/state';
import { Decoration, ViewPlugin } from '@codemirror/view';
import { structureField } from './latex-structure.js';
import { api } from '../api.js';

const MARGIN = 2000;
const BOUNDARY = /^\s*(?:\\(?:begin|end|section|subsection|subsubsection|chapter|part|paragraph|subparagraph|item|caption|label|maketitle|tableofcontents|bibliography|printbibliography|appendix|centering|includegraphics|newpage|clearpage)\b|%|\\\[|\\\]|$)/;

/** Build a LanguageTool annotation for a piece of LaTeX source. */
export function annotate(src) {
  const ann = [];
  const text = (t) => { if (t) { const last = ann[ann.length - 1]; if (last && 'text' in last) last.text += t; else ann.push({ text: t }); } };
  const markup = (m, as = '') => { if (m) ann.push(as ? { markup: m, interpretAs: as } : { markup: m }); };
  const re = /(?<!\\)%.*$|\$\$[\s\S]*?\$\$|\$[^$]*\$|\\\([\s\S]*?\\\)|\\(?:cite[a-zA-Z]*|parencite|textcite|autocite)\*?(?:\[[^\]]*\]){0,2}\{[^}]*\}|\\(?:ref|eqref|cref|Cref|autoref|pageref|nameref|vref)\*?\{[^}]*\}|\\(?:label|index|footnotemark|vspace|hspace|includegraphics|input|include)\*?(?:\[[^\]]*\])?\{[^}]*\}|\\(?:url|texttt|verb|path|bibliographystyle|usepackage|documentclass|setlength|newcommand|renewcommand)\*?(?:\[[^\]]*\])?\{[^}]*\}|\\href\{[^}]*\}|\\\\(?:\[[^\]]*\])?|\\[&%$#_{}]|\\[a-zA-Z@]+\*?(?:\[[^\]]*\])?|---|--|``|''|~|[{}]/gm;
  let last = 0;
  for (let m = re.exec(src); m; m = re.exec(src)) {
    text(src.slice(last, m.index));
    const t = m[0];
    if (t.startsWith('%')) markup(t);
    else if (t.startsWith('$') || t.startsWith('\\(')) markup(t, 'X');
    else if (/^\\(cite|parencite|textcite|autocite)/.test(t)) markup(t, '[1]');
    else if (/^\\(ref|eqref|cref|Cref|autoref|pageref|nameref|vref)/.test(t)) markup(t, '1');
    else if (/^\\(url|href)/.test(t)) markup(t, /^\\url/.test(t) ? 'example.org' : '');
    else if (/^\\(texttt|verb|path)/.test(t)) markup(t, 'X');
    else if (t.startsWith('\\\\')) markup(t, ' ');
    else if (/^\\[&%$#_{}]$/.test(t)) markup(t, t[1]);
    else if (t === '---') markup(t, '—');
    else if (t === '--') markup(t, '–');
    else if (t === '``') markup(t, '“');
    else if (t === "''") markup(t, '”');
    else if (t === '~') markup(t, ' ');
    else markup(t);
    last = m.index + t.length;
  }
  text(src.slice(last));
  return ann;
}

/** Paragraphs of prose overlapping [from, to]: [{from, to, src}]. */
function paragraphs(state, from, to) {
  const { math, blocks, preambleEnd } = state.field(structureField);
  const skip = [...math, ...blocks];
  const doc = state.doc;
  const out = [];
  let start = null;
  let end = null;
  const flush = () => {
    if (start !== null && end > start) {
      const src = state.sliceDoc(start, end);
      // Only paragraphs with an actual sentence in them (at least three words once LaTeX is set aside).
      const readable = annotate(src).map((a) => a.text ?? a.interpretAs ?? '').join('');
      if ((readable.match(/\p{L}{2,}/gu) || []).length >= 3 && src.length < 6000) out.push({ from: start, to: end, src });
    }
    start = null;
  };
  const first = doc.lineAt(Math.max(from, preambleEnd));
  const lastLine = doc.lineAt(to).number;
  for (let n = first.number; n <= lastLine; n++) {
    const line = doc.line(n);
    const inSkip = skip.some((b) => line.from < b.to && line.to > b.from);
    if (line.from < preambleEnd || inSkip) { flush(); continue; }
    const isItem = /^\s*\\item\b/.test(line.text);
    if (BOUNDARY.test(line.text) && !isItem) { flush(); continue; }
    if (isItem) {
      flush();
      const m = line.text.match(/^\s*\\item(?:\[[^\]]*\])?\s*/);
      start = line.from + m[0].length;
      end = line.to;
      continue;
    }
    if (start === null) start = line.from + (line.text.length - line.text.trimStart().length);
    end = line.to;
  }
  flush();
  return out;
}

export const grammar = {
  serverEnabled: false,
  userEnabled: localStorage.getItem('rootex.grammar') !== '0',
  projectId: null,
  lang: 'en-US',
  cache: new Map(), // `${lang}\0${src}` -> matches[] | 'pending'
  ignoredRules: new Set(JSON.parse(localStorage.getItem('rootex.grammar.ignoredRules') || '[]')),
  ignoredSpots: new Set(),
  inFlight: 0,
  backoffUntil: 0,
  listeners: new Set(),
  issueCount: 0,
  get active() { return this.serverEnabled && this.userEnabled && !!this.projectId; },
  changed() { for (const fn of this.listeners) fn(); },
  setLang(lang) { if (lang !== this.lang) { this.lang = lang; this.changed(); } },
  setUserEnabled(on) { this.userEnabled = on; localStorage.setItem('rootex.grammar', on ? '1' : '0'); this.changed(); },
  ignoreRule(rule) {
    this.ignoredRules.add(rule);
    localStorage.setItem('rootex.grammar.ignoredRules', JSON.stringify([...this.ignoredRules]));
    this.changed();
  },
  ignoreSpot(key) { this.ignoredSpots.add(key); this.changed(); },
  async init(projectId) {
    this.projectId = projectId;
    try { this.serverEnabled = (await api.get('/api/grammar/status')).enabled; } catch { this.serverEnabled = false; }
    this.changed();
  },
};

const refresh = StateEffect.define();
const marks = {
  grammar: Decoration.mark({ class: 'cm-grammar' }),
  style: Decoration.mark({ class: 'cm-grammar cm-grammar-style' }),
};

/** Grammar issues overlapping [from, to] in the current document. */
export function grammarIssuesIn(state, from, to) {
  if (!grammar.active) return [];
  const out = [];
  for (const p of paragraphs(state, from, to)) {
    const found = grammar.cache.get(`${grammar.lang}\u0000${p.src}`);
    if (!Array.isArray(found)) continue;
    for (const m of found) {
      if (grammar.ignoredRules.has(m.rule)) continue;
      const a = p.from + m.offset;
      const b = a + m.length;
      const spot = `${m.rule}\u0000${p.src.slice(m.offset, m.offset + m.length)}\u0000${p.src}`;
      if (grammar.ignoredSpots.has(spot) || b > state.doc.length) continue;
      out.push({ ...m, from: a, to: b, spot });
    }
  }
  return out;
}

const grammarPlugin = ViewPlugin.fromClass(class {
  constructor(view) {
    this.view = view;
    this.decorations = Decoration.none;
    this.timer = null;
    this.onChange = () => view.dispatch({ effects: refresh.of(null) });
    grammar.listeners.add(this.onChange);
    this.schedule(400);
  }

  update(u) {
    if (u.docChanged || u.viewportChanged || u.transactions.some((tr) => tr.effects.some((e) => e.is(refresh)))) {
      this.decorations = this.build(u.view);
      this.schedule(u.docChanged ? 1500 : 400);
    }
  }

  range(view) {
    const { from, to } = view.viewport;
    return [Math.max(0, from - MARGIN), Math.min(view.state.doc.length, to + MARGIN)];
  }

  schedule(ms) {
    clearTimeout(this.timer);
    this.timer = setTimeout(() => this.run(), ms);
  }

  async run() {
    if (!grammar.active || Date.now() < grammar.backoffUntil) return;
    const [from, to] = this.range(this.view);
    const todo = paragraphs(this.view.state, from, to).filter((p) => !grammar.cache.has(`${grammar.lang}\u0000${p.src}`));
    for (const p of todo) {
      if (grammar.inFlight >= 2) { this.schedule(800); break; }
      const key = `${grammar.lang}\u0000${p.src}`;
      grammar.cache.set(key, 'pending');
      grammar.inFlight += 1;
      api.post(`/api/projects/${grammar.projectId}/grammar`, { data: JSON.stringify({ annotation: annotate(p.src) }), language: grammar.lang })
        .then(({ matches }) => {
          grammar.cache.set(key, matches.filter((m) => m.issueType !== 'misspelling' && m.length > 0));
          this.onChange();
        })
        .catch((err) => {
          grammar.cache.delete(key);
          if (err.status === 409) { grammar.serverEnabled = false; grammar.changed(); }
          if (err.status === 429 || err.status === 502) grammar.backoffUntil = Date.now() + 30_000;
        })
        .finally(() => { grammar.inFlight -= 1; });
    }
  }

  build(view) {
    if (!grammar.active) { grammar.issueCount = 0; return Decoration.none; }
    const [from, to] = this.range(view);
    const issues = grammarIssuesIn(view.state, from, to);
    grammar.issueCount = issues.length;
    const style = new Set(['style', 'locale-violation', 'register', 'typographical', 'whitespace']);
    return Decoration.set(issues.map((m) => (style.has(m.issueType) ? marks.style : marks.grammar).range(m.from, m.to)), true);
  }

  destroy() {
    clearTimeout(this.timer);
    grammar.listeners.delete(this.onChange);
  }
}, { decorations: (v) => v.decorations });

export const grammarCheck = () => grammarPlugin;
