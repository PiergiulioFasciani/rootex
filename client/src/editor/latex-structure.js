// Document structure for the editor: headings, maths and preamble ranges, and the extensions
// built on them: section dividers, "you are here" highlighting, section and environment
// folding, auto-indent, and spell checking limited to prose.
import { StateField, EditorState, RangeSetBuilder, Compartment } from '@codemirror/state';
import { EditorView, Decoration, ViewPlugin } from '@codemirror/view';
import { foldService, indentService } from '@codemirror/language';
import { envDepth } from './latex-format.js';

const LEVELS = { part: 0, chapter: 1, section: 2, subsection: 3, subsubsection: 4, paragraph: 5 };
const HEADING_LINE = /^\s*\\(part|chapter|section|subsection|subsubsection|paragraph)(\*?)\s*(?:\[[^\]]*\])?\s*\{(.*)$/;
const STOPPERS = /^\s*\\(end\{document\}|appendix\b|bibliography\{|printbibliography|begin\{thebibliography\})/;
const NON_PROSE_ENVS = /\\begin\{(tabular\*?|tabularx|tabulary|longtable|array|tikzpicture|verbatim\*?|Verbatim|lstlisting|minted|thebibliography|filecontents\*?|comment)\}[\s\S]*?\\end\{\1\}/g;
const MATH_ENVS = /\\begin\{(equation|align|gather|multline|eqnarray|displaymath|flalign|alignat|math)(\*?)\}[\s\S]*?\\end\{\1\2\}|(?<!\\)\\\[[\s\S]*?(?<!\\)\\\]/g;

function headingTitle(rest) {
  let depth = 1;
  let i = 0;
  for (; i < rest.length; i++) {
    if (rest[i] === '\\') { i++; continue; }
    if (rest[i] === '{') depth++;
    else if (rest[i] === '}' && --depth === 0) break;
  }
  return rest.slice(0, i)
    .replace(/\\(?:textbf|textit|emph|texttt|textsc|underline)\{([^}]*)\}/g, '$1')
    .replace(/\\label\{[^}]*\}/g, '')
    .replace(/\\[a-zA-Z]+\*?/g, '').replace(/[{}~]/g, ' ').replace(/\s+/g, ' ').trim() || '(untitled)';
}

function analyse(doc) {
  const text = doc.toString();
  const headings = [];
  let stopAt = null;
  for (let n = 1; n <= doc.lines; n++) {
    const line = doc.line(n);
    if (line.text.trimStart().startsWith('%')) continue;
    const m = line.text.match(HEADING_LINE);
    if (m) headings.push({ line: n, from: line.from, to: line.to, level: LEVELS[m[1]], starred: !!m[2], title: headingTitle(m[3]) });
    else if (stopAt === null && STOPPERS.test(line.text)) stopAt = { line: n, from: line.from };
  }
  const math = [];
  MATH_ENVS.lastIndex = 0;
  for (let m = MATH_ENVS.exec(text); m; m = MATH_ENVS.exec(text)) math.push({ from: m.index, to: m.index + m[0].length });
  // Blocks that are not running prose (grammar checking skips them).
  const blocks = [];
  NON_PROSE_ENVS.lastIndex = 0;
  for (let m = NON_PROSE_ENVS.exec(text); m; m = NON_PROSE_ENVS.exec(text)) blocks.push({ from: m.index, to: m.index + m[0].length });
  const bd = text.indexOf('\\begin{document}');
  return { headings, stopAt, math, blocks, preambleEnd: bd >= 0 ? bd + '\\begin{document}'.length : 0 };
}

export const structureField = StateField.define({
  create: (state) => analyse(state.doc),
  update: (value, tr) => (tr.docChanged ? analyse(tr.state.doc) : value),
});

/** Where a heading's section ends: just before the next heading of the same or higher rank. */
function sectionEnd(state, idx) {
  const { headings, stopAt } = state.field(structureField);
  const h = headings[idx];
  for (let k = idx + 1; k < headings.length; k++) {
    if (headings[k].level <= h.level) return state.doc.line(headings[k].line - 1).to;
  }
  if (stopAt && stopAt.line > h.line) return state.doc.line(stopAt.line - 1).to;
  return state.doc.length;
}

/** The chain of headings containing a position, outermost first. */
export function sectionPath(state, pos) {
  const { headings } = state.field(structureField);
  const lineNo = state.doc.lineAt(pos).number;
  const path = [];
  for (const h of headings) {
    if (h.line > lineNo) break;
    while (path.length && path[path.length - 1].level >= h.level) path.pop();
    path.push(h);
  }
  return path;
}

// ------------------------------------------------------------------ section dividers + you-are-here

const headingDeco = [0, 1, 2, 3, 4, 5].map((lvl) => Decoration.line({ class: `cm-heading cm-heading-${lvl}` }));
const currentDeco = Decoration.line({ class: 'cm-current-section' });

const sectionPlugin = ViewPlugin.fromClass(class {
  constructor(view) { this.decorations = this.build(view); }
  update(u) {
    if (u.docChanged || u.viewportChanged || u.selectionSet) this.decorations = this.build(u.view);
  }
  build(view) {
    const { state } = view;
    const { headings } = state.field(structureField);
    const head = state.selection.main.head;
    // Current section: innermost heading (section level or deeper) containing the cursor.
    const path = sectionPath(state, head);
    const cur = path.length ? path[path.length - 1] : null;
    let curFrom = -1;
    let curTo = -1;
    if (cur) {
      curFrom = cur.from;
      curTo = sectionEnd(state, headings.indexOf(cur));
    }
    const builder = new RangeSetBuilder();
    for (const { from, to } of view.visibleRanges) {
      for (let pos = from; pos <= to;) {
        const line = state.doc.lineAt(pos);
        const h = headings.find((x) => x.line === line.number);
        if (h) builder.add(line.from, line.from, headingDeco[h.level]);
        if (line.from >= curFrom && line.from <= curTo) builder.add(line.from, line.from, currentDeco);
        pos = line.to + 1;
      }
    }
    return builder.finish();
  }
}, { decorations: (v) => v.decorations });

// ------------------------------------------------------------------ folding

const sectionFold = foldService.of((state, lineStart, lineEnd) => {
  const { headings } = state.field(structureField);
  const idx = headings.findIndex((h) => h.from === lineStart);
  if (idx < 0) return null;
  const end = sectionEnd(state, idx);
  return end > lineEnd ? { from: lineEnd, to: end } : null;
});

const envFold = foldService.of((state, lineStart, lineEnd) => {
  const text = state.sliceDoc(lineStart, lineEnd);
  const m = text.match(/\\begin\{([^}]+)\}/);
  if (!m || text.includes(`\\end{${m[1]}}`) || m[1] === 'document') return null;
  let depth = 0;
  const re = new RegExp(`\\\\(begin|end)\\{${m[1].replace(/[*]/g, '\\*')}\\}`, 'g');
  const scanTo = Math.min(state.doc.length, lineEnd + 200000);
  const after = state.sliceDoc(lineStart, scanTo);
  for (let r = re.exec(after); r; r = re.exec(after)) {
    depth += r[1] === 'begin' ? 1 : -1;
    if (depth === 0) {
      const endLine = state.doc.lineAt(lineStart + r.index);
      return endLine.from - 1 > lineEnd ? { from: lineEnd, to: endLine.from - 1 } : null;
    }
  }
  return null;
});

// ------------------------------------------------------------------ auto-indent

const latexIndent = indentService.of((context, pos) => {
  // Everything before the new line's start, including a \begin earlier on the same line.
  const before = context.state.sliceDoc(Math.max(0, pos - 60000), pos);
  let depth = envDepth(before);
  const after = context.textAfterPos(pos);
  if (/^\s*(\\end\{(?!document\})|\\\])/.test(after)) depth -= 1;
  return Math.max(0, depth) * context.unit;
});
// Re-indent a line as soon as you finish typing \end{…} or \]
const reindentOnEnd = EditorState.languageData.of(() => [{ indentOnInput: /^\s*(\\end\{[^}]*\}|\\\])$/ }]);

// ------------------------------------------------------------------ spell check (prose only)

const noSpell = Decoration.mark({ attributes: { spellcheck: 'false' } });
const NON_PROSE = /%.*$|\\begin\{(?:tabular\*?|tabularx|tabulary|longtable|array|tabu|tblr|longtblr|minipage|wrapfigure|wraptable|multicols\*?|subfigure|subtable)\}(?:\[[^\]]*\])?(?:\{[^}]*\})*(?:\[[^\]]*\])?|\$[^$]*\$|\\\([\s\S]*?\\\)|\\(?:label|ref|eqref|cref|Cref|autoref|pageref|nameref|cite[a-zA-Z]*|usepackage|RequirePackage|documentclass|begin|end|input|include|includegraphics|bibliography[a-z]*|addbibresource|url|href|texttt|path|newcommand|renewcommand|newenvironment|graphicspath|hspace|vspace|setlength|newtheorem|ref\*|adjincludegraphics|fontfamily|fontsize|sethlcolor|color|textcolor|colorbox|fcolorbox|definecolor|captionof|setcounter|addtocounter)(?![a-zA-Z@])\*?(?:\[[^\]]*\])*(?:\{[^}]*\})?(?:\[[^\]]*\])?|\\[a-zA-Z@]+\*?/g;

const spellPlugin = ViewPlugin.fromClass(class {
  constructor(view) { this.decorations = this.build(view); }
  update(u) { if (u.docChanged || u.viewportChanged) this.decorations = this.build(u.view); }
  build(view) {
    const { state } = view;
    const { math, preambleEnd } = state.field(structureField);
    const ranges = [];
    for (const { from, to } of view.visibleRanges) {
      if (from < preambleEnd) ranges.push([from, Math.min(to, preambleEnd)]);
      for (const m of math) if (m.to > from && m.from < to) ranges.push([Math.max(m.from, from), Math.min(m.to, to)]);
      for (let pos = Math.max(from, preambleEnd); pos <= to;) {
        const line = state.doc.lineAt(pos);
        NON_PROSE.lastIndex = 0;
        for (let r = NON_PROSE.exec(line.text); r; r = NON_PROSE.exec(line.text)) {
          if (r[0].length) ranges.push([line.from + r.index, line.from + r.index + r[0].length]);
        }
        pos = line.to + 1;
      }
    }
    ranges.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
    const builder = new RangeSetBuilder();
    let lastTo = -1;
    for (const [a, b] of ranges) {
      const start = Math.max(a, lastTo);
      if (b > start) { builder.add(start, b, noSpell); lastTo = b; }
    }
    return builder.finish();
  }
}, { decorations: (v) => v.decorations });

/**
 * Prose between from and to: everything except the preamble, maths, comments, commands and
 * non-prose arguments (labels, citations, file names…). Returns [start, end] pairs.
 */
export function proseRanges(state, from, to) {
  const { math, preambleEnd } = state.field(structureField);
  const blocked = [];
  if (from < preambleEnd) blocked.push([from, Math.min(to, preambleEnd)]);
  for (const m of math) if (m.to > from && m.from < to) blocked.push([Math.max(m.from, from), Math.min(m.to, to)]);
  for (let pos = Math.max(from, preambleEnd); pos <= to;) {
    const line = state.doc.lineAt(pos);
    NON_PROSE.lastIndex = 0;
    for (let r = NON_PROSE.exec(line.text); r; r = NON_PROSE.exec(line.text)) {
      if (r[0].length) blocked.push([line.from + r.index, line.from + r.index + r[0].length]);
    }
    pos = line.to + 1;
  }
  blocked.sort((a, b) => a[0] - b[0]);
  const out = [];
  let cur = from;
  for (const [a, b] of blocked) {
    if (a > cur) out.push([cur, a]);
    cur = Math.max(cur, b);
  }
  if (cur < to) out.push([cur, to]);
  return out;
}

export const spellCompartment = new Compartment();
export function spellExtension() {
  // RooTeX has its own spelling and grammar checker (spell.js, grammar.js), so the browser's
  // built-in one stays off to avoid double underlines.
  return [EditorView.contentAttributes.of({ spellcheck: 'false', autocorrect: 'off', autocapitalize: 'off' })];
}
export { spellPlugin as nativeSpellPlugin };

/** Everything LaTeX-specific, for .tex-like files. */
export function latexStructure({ spell = true } = {}) {
  return [
    structureField, sectionPlugin, sectionFold, envFold, latexIndent, reindentOnEnd,
    spellCompartment.of(spellExtension()),
  ];
}
