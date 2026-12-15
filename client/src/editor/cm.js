// CodeMirror 6 setup for collaborative LaTeX editing.
import { EditorState, Compartment, Prec, EditorSelection, Transaction } from '@codemirror/state';
import {
  EditorView, keymap, lineNumbers, highlightActiveLineGutter, highlightSpecialChars, drawSelection,
  dropCursor, rectangularSelection, crosshairCursor, highlightActiveLine,
} from '@codemirror/view';
import {
  StreamLanguage, syntaxHighlighting, defaultHighlightStyle, indentOnInput, bracketMatching,
  foldGutter, foldKeymap, HighlightStyle,
} from '@codemirror/language';
import { stex } from '@codemirror/legacy-modes/mode/stex';
import { defaultKeymap, indentWithTab } from '@codemirror/commands';
import { searchKeymap, highlightSelectionMatches } from '@codemirror/search';
import { searchExtension, openReplace } from './search.js';
import { diffLines } from 'diff';
import { latexStructure } from './latex-structure.js';
import { formatLatex } from './latex-format.js';
import { spellCheck } from './spell.js';
import { grammarCheck } from './grammar.js';
import { issueHandlers } from './issues.js';
import { reviewExtension, suggestingCompartment, suggestingOn } from './review.js';
import { autocompletion, completionKeymap, closeBrackets, closeBracketsKeymap, acceptCompletion } from '@codemirror/autocomplete';
import { latexEditing } from './latex-editing.js';
import { tags as t } from '@lezer/highlight';
import { yCollab } from 'y-codemirror.next';
import * as Y from 'yjs';

const latexHighlight = HighlightStyle.define([
  { tag: t.tagName, color: 'var(--syn-command)' },
  { tag: t.keyword, color: 'var(--syn-command)', fontWeight: '600' },
  { tag: t.atom, color: 'var(--syn-atom)' },
  { tag: t.bracket, color: 'var(--syn-bracket)' },
  { tag: t.comment, color: 'var(--syn-comment)', fontStyle: 'italic' },
  { tag: t.string, color: 'var(--syn-math)' },
  { tag: t.number, color: 'var(--syn-number)' },
  { tag: t.variableName, color: 'var(--syn-arg)' },
  { tag: t.special(t.string), color: 'var(--syn-math)' },
]);

// Every colour comes from CSS variables (styles.css), so light and dark mode both work.
const theme = EditorView.theme({
  '&': { height: '100%', fontSize: 'var(--editor-font-size, 14px)', backgroundColor: 'var(--editor-bg)', color: 'var(--text)' },
  '.cm-scroller': { fontFamily: 'var(--mono)', lineHeight: '1.65' },
  '.cm-content': { padding: '18px 0 40vh', caretColor: 'var(--caret)' },
  '.cm-line': { padding: '0 24px 0 6px' },
  '.cm-cursor, .cm-dropCursor': { borderLeftColor: 'var(--caret)', borderLeftWidth: '2px' },
  '.cm-selectionBackground, &.cm-focused > .cm-scroller > .cm-selectionLayer .cm-selectionBackground, .cm-content ::selection': {
    backgroundColor: 'var(--selection) !important',
  },
  '.cm-selectionMatch': { backgroundColor: 'var(--selection-match)', borderRadius: '2px' },
  '.cm-searchMatch': { backgroundColor: 'var(--search-match)', borderRadius: '2px', boxShadow: '0 0 0 1px var(--search-match-ring)' },
  '.cm-searchMatch.cm-searchMatch-selected, .cm-searchMatch-selected .cm-searchMatch': {
    backgroundColor: 'var(--search-current)', boxShadow: '0 0 0 1px var(--search-current-ring)',
  },
  '&.cm-focused .cm-matchingBracket': { backgroundColor: 'var(--bracket-match)', borderRadius: '2px', outline: 'none' },
  '&.cm-focused .cm-nonmatchingBracket': { backgroundColor: 'var(--danger-soft)', color: 'var(--danger)' },
  '.cm-gutters': { backgroundColor: 'var(--editor-bg)', color: 'var(--text-faint)', border: 'none' },
  '.cm-lineNumbers .cm-gutterElement': { padding: '0 10px 0 18px', minWidth: '28px', fontSize: '0.86em' },
  '.cm-activeLineGutter': { backgroundColor: 'transparent', color: 'var(--accent)', fontWeight: '600' },
  '.cm-activeLine': { backgroundColor: 'var(--active-line)' },
  '.cm-foldGutter .cm-gutterElement': { color: 'var(--text-faint)', padding: '0 4px', cursor: 'pointer' },
  '.cm-foldPlaceholder': { backgroundColor: 'var(--bg-hover)', border: '1px solid var(--border)', color: 'var(--text-muted)', padding: '0 6px', borderRadius: '4px' },
  '.cm-panels': { backgroundColor: 'var(--bg-subtle)', color: 'var(--text)' },
  '.cm-panels.cm-panels-top': { borderBottom: '1px solid var(--border)' },
  '.cm-tooltip': { backgroundColor: 'var(--bg)', color: 'var(--text)', border: '1px solid var(--border)' },
  '.cm-specialChar': { color: 'var(--danger)' },
  '.cm-ySelectionInfo': { fontFamily: 'var(--sans)', fontSize: '11px', fontWeight: '600', padding: '1px 6px', borderRadius: '4px 4px 4px 0', opacity: 1, top: '-1.35em' },
  '.cm-line.cm-error-line': { backgroundColor: 'var(--error-line)' },
  '.cm-ref-link': { textDecoration: 'underline', textDecorationColor: 'var(--accent)', cursor: 'pointer', color: 'var(--accent)' },
  '.cm-ref-tip': { padding: '6px 9px', fontSize: '12.5px', maxWidth: '380px', lineHeight: 1.4, fontFamily: 'var(--sans)' },
  '.cm-ref-tip .strong': { fontWeight: 600 },
  '.cm-ref-tip .muted': { color: 'var(--text-muted)' },
  '.cm-ref-tip .warn': { color: 'var(--danger)' },
  '.cm-ref-tip .small': { fontSize: '11px', marginTop: '3px' },
  '.cm-env-match': { backgroundColor: 'var(--bracket-match)', borderRadius: '2px' },
  '.cm-snippetField': { backgroundColor: 'var(--selection-match)', borderRadius: '2px' },
  '.cm-snippetFieldPosition': { borderLeft: '1px dotted var(--accent)' },
  '.cm-tooltip.cm-completionInfo': { padding: '6px 8px', maxWidth: '420px' },
  '.cm-snippet-preview': { margin: 0, fontFamily: 'var(--mono)', fontSize: '12px', lineHeight: 1.45, whiteSpace: 'pre', color: 'var(--text-muted)' },
  '.cm-tooltip-autocomplete > ul > li': { padding: '2px 8px' },
  '.cm-completionDetail': { marginLeft: '10px', fontStyle: 'normal', color: 'var(--text-faint)', fontSize: '0.88em' },
});

const darkQuery = typeof matchMedia === 'function' ? matchMedia('(prefers-color-scheme: dark)') : null;

/**
 * Create an editor bound to a Y.Text.
 * Hooks: onCompile(), onLocalEdit(), completionSource(context)
 */
export function createEditor({ parent, ytext, awareness, readOnly, completionSource, onCompile, onLocalEdit, onUpdate, isLatex, onImageFiles, review, onFollow, symbols, onNotice }) {
  const readOnlyComp = new Compartment();
  // Reserved for the upcoming visual (WYSIWYM) mode: decorations that render LaTeX inline.
  const visualComp = new Compartment();
  // Tells CodeMirror's built-in styles which colour scheme we are in, and follows OS changes live.
  const darkComp = new Compartment();
  const isDark = () => !!darkQuery?.matches;
  // Undo covers the text and its suggestion records together; accept/reject (origin 'review') too.
  const undoManager = new Y.UndoManager([ytext, ytext.doc.getMap('suggestions')], { trackedOrigins: new Set(['review']) });

  const wrap = (before, after) => (view) => { wrapSelection(view, before, after); return true; };

  const view = new EditorView({
    parent,
    state: EditorState.create({
      doc: ytext.toString(),
      extensions: [
        lineNumbers(), highlightActiveLineGutter(), highlightSpecialChars(), foldGutter(),
        drawSelection(), dropCursor(), EditorState.allowMultipleSelections.of(true), indentOnInput(),
        syntaxHighlighting(latexHighlight), syntaxHighlighting(defaultHighlightStyle, { fallback: true }),
        bracketMatching(), closeBrackets(), rectangularSelection(), crosshairCursor(), highlightActiveLine(),
        highlightSelectionMatches(), EditorView.lineWrapping, searchExtension(),
        darkComp.of(EditorView.darkTheme.of(isDark())),
        isLatex ? [StreamLanguage.define(stex), latexStructure(), spellCheck(), grammarCheck(), issueHandlers()] : [],
        // Paste or drop images straight into a LaTeX file: open the image dialog with them.
        isLatex && onImageFiles ? EditorView.domEventHandlers({
          paste(e) {
            const files = [...(e.clipboardData?.files || [])].filter((f) => /^image\//.test(f.type) || f.type === 'application/pdf');
            if (!files.length) return false;
            e.preventDefault();
            onImageFiles(files);
            return true;
          },
          drop(e, view) {
            const files = [...(e.dataTransfer?.files || [])].filter((f) => /^image\//.test(f.type) || /\.(pdf|eps)$/i.test(f.name));
            if (!files.length) return false;
            e.preventDefault();
            const pos = view.posAtCoords({ x: e.clientX, y: e.clientY });
            if (pos != null) view.dispatch({ selection: { anchor: pos } });
            onImageFiles(files);
            return true;
          },
        }) : [],
        // Tab accepts the highlighted completion (Enter does too); otherwise Tab moves between a
        // snippet's fields, nests an empty list item, or indents.
        Prec.highest(keymap.of([{ key: 'Tab', run: acceptCompletion }])),
        isLatex ? latexEditing({ onFollow, symbols, onNotice }) : [],
        autocompletion({ override: completionSource ? [completionSource] : [], activateOnTyping: true, icons: false, maxRenderedOptions: 80 }),
        Prec.high(keymap.of([
          { key: 'Mod-s', preventDefault: true, run: () => { onCompile?.(); return true; } },
          { key: 'Mod-Enter', preventDefault: true, run: () => { onCompile?.(); return true; } },
          { key: 'Mod-b', run: wrap('\\textbf{', '}') },
          { key: 'Mod-i', run: wrap('\\textit{', '}') },
          { key: 'Mod-h', preventDefault: true, run: openReplace },
          { key: 'Shift-Alt-f', preventDefault: true, run: (v) => { tidy(v); return true; } },
        ])),
        keymap.of([...closeBracketsKeymap, ...defaultKeymap, ...searchKeymap, ...foldKeymap, ...completionKeymap, indentWithTab]),
        yCollab(ytext, awareness, { undoManager }),
        review ? [reviewExtension({ ...review, undoManager }), suggestingCompartment.of(suggestingOn(!!review.suggesting))] : [],
        readOnlyComp.of([EditorState.readOnly.of(readOnly), EditorView.editable.of(!readOnly)]),
        visualComp.of([]),
        theme,
        EditorView.updateListener.of((u) => {
          if (u.docChanged || u.selectionSet) onUpdate?.(u.view, u.docChanged);
          if (u.docChanged && u.transactions.some((tr) => tr.annotation(Transaction.userEvent) !== undefined)) {
            onLocalEdit?.();
          }
        }),
      ],
    }),
  });

  const onScheme = () => view.dispatch({ effects: darkComp.reconfigure(EditorView.darkTheme.of(isDark())) });
  darkQuery?.addEventListener('change', onScheme);
  onUpdate?.(view, true);

  return {
    view,
    undoManager,
    isLatex,
    tidy: () => tidy(view),

    setReadOnly(ro) {
      view.dispatch({ effects: readOnlyComp.reconfigure([EditorState.readOnly.of(ro), EditorView.editable.of(!ro)]) });
    },
    wrap(before, after, placeholder) { wrapSelection(view, before, after, placeholder); view.focus(); },
    insert(snippet) { insertSnippet(view, snippet); view.focus(); },
    hasSelection() { return !view.state.selection.main.empty; },
    setSuggesting(on) { view.dispatch({ effects: suggestingCompartment.reconfigure(suggestingOn(on)) }); },
    selectedText() { const r = view.state.selection.main; return view.state.sliceDoc(r.from, r.to); },
    gotoLine(line, col = 0, length = 0) {
      const n = Math.max(1, Math.min(line, view.state.doc.lines));
      const l = view.state.doc.line(n);
      const from = Math.min(l.to, l.from + col);
      const to = Math.min(view.state.doc.length, from + length);
      view.dispatch({ selection: { anchor: from, head: to }, effects: EditorView.scrollIntoView(from, { y: 'center' }) });
      view.focus();
    },
    destroy() { darkQuery?.removeEventListener('change', onScheme); undoManager.destroy(); view.destroy(); },
  };
}

/** Wrap each selection in before/after (e.g. \textbf{…}); with no selection insert a placeholder. */
export function wrapSelection(view, before, after, placeholder = '') {
  view.dispatch(view.state.changeByRange((range) => {
    const text = view.state.sliceDoc(range.from, range.to) || placeholder;
    const insert = before + text + after;
    const start = range.from + before.length;
    return {
      changes: { from: range.from, to: range.to, insert },
      range: EditorSelection.range(start, start + text.length),
    };
  }), { userEvent: 'input.format', scrollIntoView: true });
}

/**
 * Insert a block snippet on its own line(s). "$|" marks where the cursor goes,
 * "$sel" is replaced by the current selection.
 */
export function insertSnippet(view, snippet) {
  const { state } = view;
  const range = state.selection.main;
  const sel = state.sliceDoc(range.from, range.to);
  const line = state.doc.lineAt(range.from);
  const indent = line.text.match(/^\s*/)[0];
  let text = snippet.replace('$sel', sel).split('\n').map((l, i) => (i ? indent + l : l)).join('\n');
  const atLineStart = range.from === line.from + indent.length && !sel && line.text.trim() === '';
  if (!atLineStart && snippet.includes('\n')) text = '\n' + indent + text;
  const cursor = text.indexOf('$|');
  text = text.replace('$|', '');
  view.dispatch({
    changes: { from: range.from, to: range.to, insert: text },
    selection: { anchor: range.from + (cursor >= 0 ? cursor : text.length) },
    userEvent: 'input.snippet',
    scrollIntoView: true,
  });
}

/**
 * Re-format the document with the LaTeX tidy-up rules, applying only the lines that change
 * (so collaborators' cursors stay put). Returns the number of changed lines.
 */
export function tidy(view) {
  const before = view.state.doc.toString();
  const after = formatLatex(before);
  if (after === before) return 0;
  const changes = [];
  let pos = 0;
  let changed = 0;
  let pending = null;
  for (const part of diffLines(before, after)) {
    if (part.removed) {
      pending = { from: pos, to: pos + part.value.length, insert: '' };
      pos += part.value.length;
      changed += part.count;
    } else if (part.added) {
      if (pending && pending.to === pos) pending.insert = part.value;
      else changes.push({ from: pos, to: pos, insert: part.value });
      changed += part.count;
      if (pending) { changes.push(pending); pending = null; }
    } else {
      if (pending) { changes.push(pending); pending = null; }
      pos += part.value.length;
    }
  }
  if (pending) changes.push(pending);
  view.dispatch({ changes, userEvent: 'input.tidy' });
  return changed;
}
