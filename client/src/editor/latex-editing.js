// Editing conveniences for LaTeX, in the spirit of TeXstudio, Overleaf and VS Code's LaTeX Workshop:
//   - Enter after \begin{…} closes the environment; Enter in a list starts a new \item, and Enter
//     on an empty \item leaves the list (like bullets in Word); Tab / Shift-Tab on an empty \item
//     nests or un-nests it
//   - renaming \begin{x} renames its \end{x} (and the other way round)
//   - the matching \begin/\end is highlighted next to the cursor
//   - \[ \( \{ close themselves; $ pairs up and wraps a selection
//   - new lines are indented to the environment they are in
import { EditorState, EditorSelection, Prec } from '@codemirror/state';
import { EditorView, Decoration, ViewPlugin, keymap, hoverTooltip } from '@codemirror/view';
import { indentService, indentUnit, getIndentUnit } from '@codemirror/language';
import { insertNewlineAndIndent } from '@codemirror/commands';
import { ySyncAnnotation } from 'y-codemirror.next';
import { maskComments } from '../../../shared/beamer.js';

// ------------------------------------------------------------------ preferences (per browser)
const PREFS_KEY = 'rootex.typing';
const DEFAULT_PREFS = { environments: true, pairs: true, pasteEscape: true };
export const typingPrefs = {
  get() { try { return { ...DEFAULT_PREFS, ...JSON.parse(localStorage.getItem(PREFS_KEY) || '{}') }; } catch { return { ...DEFAULT_PREFS }; } },
  set(key, value) { const p = typingPrefs.get(); p[key] = value; try { localStorage.setItem(PREFS_KEY, JSON.stringify(p)); } catch { /* private mode */ } },
};

export const LIST_ENVS = new Set(['itemize', 'enumerate', 'description', 'compactitem', 'compactenum', 'inparaenum', 'asparaitem', 'checklist']);
const VERBATIM = /^(verbatim\*?|lstlisting|minted|Verbatim|comment)$/;

// ------------------------------------------------------------------ environments in a document

const envCache = new WeakMap();
/**
 * All \begin/\end pairs of a document: [{ name, begin: {from, to, nameFrom, nameTo}, end: {...} | null }].
 * Comments are ignored. Cached per document version.
 */
export function environments(doc) {
  const hit = envCache.get(doc);
  if (hit) return hit;
  const text = maskComments(doc.toString());
  const re = /\\(begin|end)\s*\{([^}\n]*)\}/g;
  const stack = [];
  const pairs = [];
  const orphans = [];
  let m;
  while ((m = re.exec(text))) {
    const nameFrom = m.index + m[0].indexOf('{') + 1;
    const tag = { from: m.index, to: m.index + m[0].length, nameFrom, nameTo: nameFrom + m[2].length, name: m[2].trim() };
    if (m[1] === 'begin') {
      const pair = { name: tag.name, begin: tag, end: null };
      stack.push(pair);
      pairs.push(pair);
    } else {
      // match the innermost open environment with this name (tolerates a stray \end)
      let i = stack.length - 1;
      while (i >= 0 && stack[i].name !== tag.name) i--;
      if (i < 0) { orphans.push(tag); continue; }
      stack[i].end = tag;
      stack.length = i;
    }
  }
  const result = { pairs, orphans };
  envCache.set(doc, result);
  return result;
}

/** The innermost environment containing pos (between the end of \begin{…} and the start of \end{…}). */
export function enclosingEnv(state, pos, filter = () => true) {
  let best = null;
  for (const p of environments(state.doc).pairs) {
    if (p.begin.to <= pos && (!p.end || pos <= p.end.from) && filter(p)) {
      if (!best || p.begin.from > best.begin.from) best = p;
    }
  }
  return best;
}

function tagAt(state, pos) {
  for (const p of environments(state.doc).pairs) {
    if (p.begin.from <= pos && pos <= p.begin.to) return { pair: p, side: 'begin' };
    if (p.end && p.end.from <= pos && pos <= p.end.to) return { pair: p, side: 'end' };
  }
  return null;
}

const lineIndent = (text) => /^[ \t]*/.exec(text)[0];

// ------------------------------------------------------------------ Enter

/** Text placed on the first line of a new environment's body. */
function bodyStart(name) {
  if (LIST_ENVS.has(name)) return name === 'description' ? '\\item[] ' : '\\item ';
  return '';
}

function smartEnter(view) {
  const { state } = view;
  if (!typingPrefs.get().environments) return false;
  if (state.readOnly || state.selection.ranges.length > 1 || !state.selection.main.empty) return false;
  const pos = state.selection.main.head;
  const line = state.doc.lineAt(pos);
  const before = line.text.slice(0, pos - line.from);
  const after = line.text.slice(pos - line.from);
  const indent = lineIndent(line.text);
  const unit = state.facet(indentUnit);

  // 1. Right after \begin{env} (and its arguments): open the environment, closing it if needed.
  const open = /\\begin\{([^}]+)\}((?:\s*\[[^\]]*\]|\s*\{[^}]*\})*)\s*$/.exec(before);
  if (open && !after.trim()) {
    const name = open[1].trim();
    if (VERBATIM.test(name)) return false;
    const pair = environments(state.doc).pairs.find((p) => p.begin.from === line.from + open.index);
    const closed = pair?.end && lineIndent(state.doc.lineAt(pair.end.from).text) === indent;
    const start = bodyStart(name);
    const insert = `\n${indent}${unit}${start}${closed ? '' : `\n${indent}\\end{${name}}`}`;
    view.dispatch({ changes: { from: pos, to: line.to, insert }, selection: { anchor: pos + 1 + indent.length + unit.length + start.length }, scrollIntoView: true, userEvent: 'input' });
    return true;
  }

  // 2. In a list: a new \item, or leave the list from an empty one.
  const list = enclosingEnv(state, pos, (p) => LIST_ENVS.has(p.name));
  const item = /^(\s*)\\item\b(\[[^\]]*\])?\s?/.exec(line.text);
  if (list && item && pos >= line.from + item[0].length - (item[0].endsWith(' ') ? 1 : 0)) {
    const empty = !line.text.slice(item[0].length).trim();
    if (empty && list.end) {
      // Leave the list: remove the empty item, continue after \end{…} (like pressing Enter twice in Word).
      const endLine = state.doc.lineAt(list.end.from);
      const outer = lineIndent(endLine.text);
      const del = { from: line.from - 1 >= 0 ? line.from - 1 : line.from, to: line.to };
      const ins = { from: endLine.to, insert: `\n${outer}` };
      const changes = state.changes([del, ins]);
      view.dispatch({ changes, selection: { anchor: changes.mapPos(endLine.to, 1) }, scrollIntoView: true, userEvent: 'input' });
      return true;
    }
    const prefix = list.name === 'description' ? '\\item[] ' : '\\item ';
    const insert = `\n${item[1]}${prefix}`;
    const cursor = pos + insert.length - (list.name === 'description' ? 2 : 0);
    view.dispatch({ changes: { from: pos, to: pos + (after.length - after.trimStart().length), insert }, selection: { anchor: cursor }, scrollIntoView: true, userEvent: 'input' });
    return true;
  }
  return false;
}

// ------------------------------------------------------------------ Tab / Shift-Tab on an empty item

function emptyItemLine(state) {
  if (state.selection.ranges.length > 1 || !state.selection.main.empty) return null;
  const pos = state.selection.main.head;
  const line = state.doc.lineAt(pos);
  if (!/^\s*\\item(\[\])?\s*$/.test(line.text) || pos !== line.to) return null;
  const list = enclosingEnv(state, pos, (p) => LIST_ENVS.has(p.name));
  return list ? { line, list } : null;
}

/** Tab on an empty \item: make it the first item of a nested list. */
function nestItem(view) {
  if (!typingPrefs.get().environments) return false;
  const it = emptyItemLine(view.state);
  if (!it) return false;
  const { line, list } = it;
  const indent = lineIndent(line.text);
  const unit = view.state.facet(indentUnit);
  const name = list.name === 'description' ? 'itemize' : list.name;
  const insert = `${indent}\\begin{${name}}\n${indent}${unit}\\item \n${indent}\\end{${name}}`;
  view.dispatch({ changes: { from: line.from, to: line.to, insert }, selection: { anchor: line.from + insert.indexOf('\\item ') + 6 }, userEvent: 'input' });
  return true;
}

/** Shift-Tab on an empty last \item of a nested list: move it out to the outer list. */
function unnestItem(view) {
  const { state } = view;
  if (!typingPrefs.get().environments) return false;
  const it = emptyItemLine(state);
  if (!it) return false;
  const { line, list } = it;
  if (!list.end) return false;
  const outer = enclosingEnv(state, list.begin.from, (p) => LIST_ENVS.has(p.name) && p !== list);
  if (!outer || !outer.end) return false;
  const endLine = state.doc.lineAt(list.end.from);
  if (endLine.number !== line.number + 1) return false; // only the last item
  const itemIndent = lineIndent(state.doc.lineAt(list.begin.from).text);
  const prefix = outer.name === 'description' ? '\\item[] ' : '\\item ';
  // Was this the list's only item? Then remove the whole nested list.
  const body = state.sliceDoc(list.begin.to, line.from);
  const onlyItem = !/\\item\b/.test(body);
  const beginLine = state.doc.lineAt(list.begin.from);
  const changes = onlyItem
    ? state.changes({ from: beginLine.from, to: endLine.to, insert: `${itemIndent}${prefix}` })
    : state.changes([{ from: line.from - 1, to: line.to }, { from: endLine.to, insert: `\n${itemIndent}${prefix}` }]);
  view.dispatch({ changes, selection: { anchor: onlyItem ? beginLine.from + itemIndent.length + prefix.length : changes.mapPos(endLine.to, 1) }, userEvent: 'input' });
  return true;
}

// ------------------------------------------------------------------ keep \begin{x} and \end{x} in step

const envNameSync = EditorState.transactionFilter.of((tr) => {
  if (!tr.docChanged || tr.annotation(ySyncAnnotation)) return tr;
  if (!tr.isUserEvent('input') && !tr.isUserEvent('delete')) return tr;
  if (!typingPrefs.get().environments) return tr;
  let change = null;
  let count = 0;
  tr.changes.iterChanges((fromA, toA, fromB, toB) => { count++; change = { fromA, toA, fromB, toB }; });
  if (count !== 1) return tr;
  const start = tr.startState;
  const tag = (() => {
    for (const p of environments(start.doc).pairs) {
      for (const side of ['begin', 'end']) {
        const t = p[side];
        if (t && change.fromA >= t.nameFrom && change.toA <= t.nameTo) return { pair: p, side, t };
      }
    }
    return null;
  })();
  if (!tag) return tr;
  const other = tag.side === 'begin' ? tag.pair.end : tag.pair.begin;
  if (!other) return tr;
  const newTo = tr.changes.mapPos(tag.t.nameTo, 1);
  const newName = tr.newDoc.sliceString(tag.t.nameFrom, newTo);
  if (/[{}\\\n]/.test(newName)) return tr;
  const from = tr.changes.mapPos(other.nameFrom, -1);
  const to = tr.changes.mapPos(other.nameTo, 1);
  if (tr.newDoc.sliceString(from, to) === newName) return tr;
  return [tr, { changes: { from, to, insert: newName }, sequential: true }];
});

// ------------------------------------------------------------------ highlight the matching \begin / \end

const envMatchMark = Decoration.mark({ class: 'cm-env-match' });
const envMatch = ViewPlugin.fromClass(class {
  constructor(view) { this.decorations = this.build(view); }
  update(u) { if (u.docChanged || u.selectionSet) this.decorations = this.build(u.view); }
  build(view) {
    const r = view.state.selection.main;
    if (!r.empty) return Decoration.none;
    const hit = tagAt(view.state, r.head);
    if (!hit || !hit.pair.end) return Decoration.none;
    const { begin, end } = hit.pair;
    return Decoration.set([envMatchMark.range(begin.from, begin.to), envMatchMark.range(end.from, end.to)]);
  }
}, { decorations: (v) => v.decorations });

// ------------------------------------------------------------------ typing helpers: \[ \( \{ and $

const CLOSE = { '[': '\\]', '(': '\\)', '{': '\\}' };
const backslashes = (text) => { let n = 0; for (let i = text.length - 1; i >= 0 && text[i] === '\\'; i--) n++; return n; };

function unescapedDollars(text) {
  let n = 0;
  for (let i = 0; i < text.length; i++) if (text[i] === '$' && backslashes(text.slice(0, i)) % 2 === 0) n++;
  return n;
}

const typing = Prec.high(EditorView.inputHandler.of((view, from, to, text) => {
  const { state } = view;
  if (state.readOnly || view.composing || state.selection.ranges.length > 1) return false;
  if (!typingPrefs.get().pairs) return false;
  const line = state.doc.lineAt(from);
  const before = line.text.slice(0, from - line.from);
  // \[ → \[ \],  \( → \( \),  \{ → \{ \}
  if (CLOSE[text] && from === to && backslashes(before) % 2 === 1) {
    view.dispatch({ changes: { from, insert: text + CLOSE[text] }, selection: { anchor: from + 1 }, userEvent: 'input.type' });
    return true;
  }
  if (text !== '$' || backslashes(before) % 2 === 1) return false;
  // $ with a selection: wrap it in $…$
  if (from !== to) {
    view.dispatch({ changes: [{ from, insert: '$' }, { from: to, insert: '$' }], selection: EditorSelection.range(from + 1, to + 1), userEvent: 'input.type' });
    return true;
  }
  const next = state.sliceDoc(from, from + 1);
  const closing = unescapedDollars(before) % 2 === 1;
  if (closing && next === '$') { // step over the closing $
    view.dispatch({ selection: { anchor: from + 1 }, userEvent: 'select' });
    return true;
  }
  if (!closing && (!next || /[\s.,;:)\]}]/.test(next)) && !/\$$/.test(before)) {
    view.dispatch({ changes: { from, insert: '$$' }, selection: { anchor: from + 1 }, userEvent: 'input.type' });
    return true;
  }
  return false;
}));

// Backspace inside an empty pair we created ($|$, \[|\]): remove both.
function deletePair(view) {
  const { state } = view;
  if (state.selection.ranges.length > 1 || !state.selection.main.empty) return false;
  const pos = state.selection.main.head;
  const around = state.sliceDoc(pos - 2, pos + 2);
  if (state.sliceDoc(pos - 1, pos + 1) === '$$' && unescapedDollars(state.doc.lineAt(pos).text.slice(0, pos - state.doc.lineAt(pos).from - 1)) % 2 === 0) {
    view.dispatch({ changes: { from: pos - 1, to: pos + 1 }, userEvent: 'delete.backward' });
    return true;
  }
  if (/^\\[[({]\\[\])}]$/.test(around) && CLOSE[around[1]] === around.slice(2)) {
    view.dispatch({ changes: { from: pos - 1, to: pos + 2 }, userEvent: 'delete.backward' });
    return true;
  }
  return false;
}

// ------------------------------------------------------------------ indentation

/** New lines inside an environment get one level more than its \begin; \end lines line up with it. */
const latexIndent = indentService.of((context, pos) => {
  const state = context.state;
  const line = state.doc.lineAt(pos);
  const unit = getIndentUnit(state);
  const rest = context.textAfterPos(pos).trimStart();
  const env = enclosingEnv(state, pos, (p) => p.name !== 'document' && !VERBATIM.test(p.name));
  const baseOf = (p) => context.lineIndent(state.doc.lineAt(p.begin.from).from);
  if (/^\\end\b/.test(rest)) {
    const m = /^\\end\s*\{([^}]*)\}?/.exec(rest);
    const owner = enclosingEnv(state, pos, (p) => !m || !m[1] || p.name === m[1].trim());
    return owner ? baseOf(owner) : null;
  }
  if (env) {
    // don't fight lines that start a frame/section on the \begin line itself
    if (state.doc.lineAt(env.begin.from).number === line.number) return null;
    return baseOf(env) + unit;
  }
  return null;
});

// ------------------------------------------------------------------ references: Ctrl+click and hover

const REF_RE = /\\(?:ref|eqref|cref|Cref|autoref|pageref|nameref|vref|labelcref)\*?\{([^}]*)\}/g;
const CITE_RE = /\\(?:cite|citet|citep|citealt|citealp|citeauthor|citeyear|parencite|textcite|autocite|footcite|nocite|Citet|Citep)\*?(?:\[[^\]]*\]){0,2}\{([^}]*)\}/g;
const FILE_RE = /\\(?:input|include|subfile|includegraphics(?:\[[^\]]*\])?|bibliography|addbibresource)\{([^}]*)\}/g;

/** What is under `pos`: { kind: 'label' | 'cite' | 'file', name, from, to, command } or null. */
export function referenceAt(state, pos) {
  const line = state.doc.lineAt(pos);
  for (const [re, kind] of [[REF_RE, 'label'], [CITE_RE, 'cite'], [FILE_RE, 'file']]) {
    re.lastIndex = 0;
    let m;
    while ((m = re.exec(line.text))) {
      const argFrom = line.from + m.index + m[0].lastIndexOf('{') + 1;
      const argTo = line.from + m.index + m[0].length - 1;
      if (pos < argFrom || pos > argTo) continue;
      // in a list of keys, the one under the cursor
      let start = argFrom;
      for (const part of m[1].split(',')) {
        const end = start + part.length;
        if (pos >= start && pos <= end) {
          const name = part.trim();
          if (!name) return null;
          return { kind, name, from: start + part.indexOf(name), to: start + part.indexOf(name) + name.length, command: m[0].slice(1, m[0].indexOf('{')).replace(/\[.*$/, '') };
        }
        start = end + 1;
      }
    }
  }
  return null;
}

function followHandlers(onFollow) {
  return EditorView.domEventHandlers({
    mousedown(e, view) {
      if (!(e.ctrlKey || e.metaKey) || e.button !== 0 || e.altKey || e.shiftKey) return false;
      const pos = view.posAtCoords({ x: e.clientX, y: e.clientY });
      if (pos == null) return false;
      const ref = referenceAt(view.state, pos);
      if (!ref) return false;
      e.preventDefault();
      onFollow(ref);
      return true;
    },
  });
}

/** Ctrl/Cmd held over a reference: underline it, like a link. */
const linkHint = ViewPlugin.fromClass(class {
  constructor(view) {
    this.view = view;
    this.decorations = Decoration.none;
    this.onMove = (e) => this.track(e);
    this.onKey = (e) => { if (!(e.ctrlKey || e.metaKey)) this.clear(); };
    view.contentDOM.addEventListener('mousemove', this.onMove);
    window.addEventListener('keyup', this.onKey);
  }
  track(e) {
    const view = this.view;
    if (!(e.ctrlKey || e.metaKey)) return this.clear();
    const pos = view.posAtCoords({ x: e.clientX, y: e.clientY });
    const ref = pos == null ? null : referenceAt(view.state, pos);
    const key = ref ? `${ref.from}-${ref.to}` : '';
    if (key === this.key) return;
    this.key = key;
    this.decorations = ref ? Decoration.set([Decoration.mark({ class: 'cm-ref-link' }).range(ref.from, ref.to)]) : Decoration.none;
    view.dispatch({});
  }
  clear() { if (this.key) { this.key = ''; this.decorations = Decoration.none; this.view.dispatch({}); } }
  update() {}
  destroy() { this.view.contentDOM.removeEventListener('mousemove', this.onMove); window.removeEventListener('keyup', this.onKey); }
}, { decorations: (v) => v.decorations });

function referenceHover(symbols) {
  return hoverTooltip((view, pos) => {
    const ref = referenceAt(view.state, pos);
    if (!ref || ref.kind === 'file') return null;
    const sym = symbols() || {};
    let lines = null;
    if (ref.kind === 'cite') {
      const c = (sym.citations || []).find((x) => x.key === ref.name);
      lines = c
        ? [[c.author?.replace(/\s+and\s+/g, '; ') || 'Unknown author', 'strong'], [c.title || '', ''], [c.file, 'muted']]
        : [[`No entry “${ref.name}” in the project’s .bib files`, 'muted']];
    } else {
      const l = (sym.labels || []).filter((x) => x.label === ref.name);
      lines = l.length
        ? [[`Defined in ${l[0].file}`, ''], ...(l.length > 1 ? [[`Defined ${l.length} times: the reference is ambiguous`, 'warn']] : [])]
        : [[`No \\label{${ref.name}} in the project`, 'warn']];
    }
    lines.push(['Ctrl+click (⌘-click on a Mac) to go there', 'muted small']);
    return {
      pos: ref.from, end: ref.to, above: true,
      create: () => {
        const dom = document.createElement('div');
        dom.className = 'cm-ref-tip';
        for (const [text, cls] of lines) {
          if (!text) continue;
          const p = document.createElement('div');
          p.className = cls;
          p.textContent = text;
          dom.append(p);
        }
        return { dom };
      },
    };
  }, { hoverTime: 350 });
}

// ------------------------------------------------------------------ pasting plain text

const MATH_ENVS = /^(equation|align|gather|multline|eqnarray|math|displaymath|flalign|alignat)\*?$/;
const RAW_ENVS = /^(verbatim\*?|lstlisting|minted|Verbatim|comment|tikzpicture|tabular\*?|array)$/;

/** Is pos in a place where plain text is typeset as text (not maths, code, a URL or the preamble)? */
function inProse(state, pos) {
  const text = state.doc.toString();
  const begin = text.indexOf('\\begin{document}');
  if (begin < 0 || pos < begin) return false;
  if (enclosingEnv(state, pos, (p) => MATH_ENVS.test(p.name) || RAW_ENVS.test(p.name))) return false;
  const line = state.doc.lineAt(pos);
  const before = line.text.slice(0, pos - line.from);
  if (unescapedDollars(before) % 2 === 1) return false;
  if (/\\(?:url|href|path|input|include|label|ref|cite\w*|includegraphics(?:\[[^\]]*\])?)\{[^}]*$/.test(before)) return false;
  const back = text.slice(Math.max(0, pos - 2000), pos);
  if (back.lastIndexOf('\\[') > back.lastIndexOf('\\]') || back.lastIndexOf('\\(') > back.lastIndexOf('\\)')) return false;
  return true;
}

/** Text copied from Word, a web page or an email: escape LaTeX's special characters. */
export function escapePlain(text) {
  return text.replace(/([%&#_$])/g, '\\$1');
}

function pasteHandler(onNotice) {
  return EditorView.domEventHandlers({
    paste(e, view) {
      if (!typingPrefs.get().pasteEscape || view.state.readOnly) return false;
      if ([...(e.clipboardData?.files || [])].length) return false;
      const text = e.clipboardData?.getData('text/plain');
      if (!text || text.includes('\\') || !/[%&#_$]/.test(text)) return false;
      // a lone URL, e-mail address or file name is left alone
      if (/^\s*\S+\s*$/.test(text) && /[/@.]/.test(text) && !/\s/.test(text.trim())) return false;
      const { from, to } = view.state.selection.main;
      if (view.state.selection.ranges.length > 1 || !inProse(view.state, from)) return false;
      e.preventDefault();
      const insert = escapePlain(text.replace(/\r\n?/g, '\n'));
      view.dispatch({ changes: { from, to, insert }, selection: { anchor: from + insert.length }, userEvent: 'input.paste', scrollIntoView: true });
      onNotice?.('Pasted as text: % & # _ $ were escaped so LaTeX prints them. Ctrl+Z to undo, or turn this off in ⋯ → Typing helpers.');
      return true;
    },
  });
}

export function latexEditing({ onFollow, symbols, onNotice } = {}) {
  return [
    typing,
    onFollow ? [followHandlers(onFollow), linkHint, keymap.of([{ key: 'F12', run: (view) => { const ref = referenceAt(view.state, view.state.selection.main.head); if (!ref) return false; onFollow(ref); return true; } }])] : [],
    symbols ? referenceHover(symbols) : [],
    pasteHandler(onNotice),
    envNameSync,
    envMatch,
    latexIndent,
    EditorState.languageData.of(() => [{ indentOnInput: /^\s*\\end\{[^}]*\}$/ }]),
    // Tab / Shift-Tab on an empty \item come before a snippet's own Tab handling
    Prec.highest(keymap.of([{ key: 'Tab', run: nestItem }, { key: 'Shift-Tab', run: unnestItem }])),
    Prec.high(keymap.of([
      { key: 'Enter', run: smartEnter },
      { key: 'Backspace', run: deletePair },
      { key: 'Shift-Enter', run: insertNewlineAndIndent },
    ])),
  ];
}
