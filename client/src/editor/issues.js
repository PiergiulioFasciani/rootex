// Right-click (or Ctrl+.) on an underlined word: spelling suggestions, grammar fixes,
// "add to dictionary" and "ignore".
import { EditorView, keymap } from '@codemirror/view';
import { Prec } from '@codemirror/state';
import { h, menu, toast } from '../dom.js';
import { spellChecker, misspellingsIn } from './spell.js';
import { grammar, grammarIssuesIn } from './grammar.js';

export const LANG_NAMES = { 'en-US': 'English (US)', 'en-GB': 'English (UK)', it: 'Italian', fr: 'French', de: 'German', es: 'Spanish' };

function issuesAt(view, pos) {
  const line = view.state.doc.lineAt(pos);
  const spell = spellChecker.enabled ? misspellingsIn(view.state, line.from, line.to).find((m) => m.from <= pos && pos <= m.to) : null;
  const gram = grammarIssuesIn(view.state, Math.max(0, line.from - 2000), Math.min(view.state.doc.length, line.to + 2000))
    .filter((m) => m.from <= pos && pos <= m.to)
    .sort((a, b) => (a.to - a.from) - (b.to - b.from))[0] || null;
  return { spell, gram };
}

function replace(view, from, to, expected, insert) {
  if (view.state.sliceDoc(from, to) !== expected) return toast('The text changed meanwhile. Try again.', 'error');
  view.dispatch({ changes: { from, to, insert }, selection: { anchor: from + insert.length }, userEvent: 'input.correct' });
  view.focus();
}

export async function openIssueMenu(view, pos, coords = null) {
  const { spell, gram } = issuesAt(view, pos);
  if (!spell && !gram) return false;
  const editable = !view.state.readOnly;
  const items = [];

  if (gram) {
    const found = view.state.sliceDoc(gram.from, gram.to);
    items.push({ header: gram.message, note: gram.category || 'Grammar' });
    if (editable) for (const r of gram.replacements.slice(0, 5)) items.push({ label: r || '(remove)', strong: true, onClick: () => replace(view, gram.from, gram.to, found, r) });
    items.push({ label: 'Ignore here', onClick: () => grammar.ignoreSpot(gram.spot) });
    if (gram.rule) items.push({ label: 'Ignore this kind of issue', onClick: () => { grammar.ignoreRule(gram.rule); toast('Hidden for this kind of issue'); } });
  }
  if (spell) {
    if (items.length) items.push('-');
    items.push({ header: `“${spell.word}” is not in the ${LANG_NAMES[spellChecker.lang] || spellChecker.lang} dictionary` });
    const suggestions = await spellChecker.suggest(spell.word);
    if (editable) {
      if (suggestions.length) for (const s of suggestions.slice(0, 6)) items.push({ label: s, strong: true, onClick: () => replace(view, spell.from, spell.to, spell.word, s) });
      else items.push({ label: 'No suggestions', disabled: true, onClick: () => {} });
    }
    items.push({ label: 'Add to my dictionary', icon: 'plus', onClick: () => { spellChecker.addToDictionary(spell.word).catch((e) => toast(e.message, 'error')); toast(`Added “${spell.word}”`); } });
    items.push({ label: 'Ignore everywhere for now', onClick: () => spellChecker.ignore(spell.word) });
  }

  const at = coords || view.coordsAtPos(pos);
  const anchor = h('div', { style: { position: 'fixed', left: `${at.x ?? at.left}px`, top: `${(at.y ?? at.bottom) + 2}px`, width: '1px', height: '1px' } });
  document.body.append(anchor);
  menu(anchor, items);
  anchor.remove();
  return true;
}

export function issueHandlers() {
  return [
    EditorView.domEventHandlers({
      contextmenu(e, view) {
        const pos = view.posAtCoords({ x: e.clientX, y: e.clientY });
        if (pos == null) return false;
        const { spell, gram } = issuesAt(view, pos);
        if (!spell && !gram) return false; // normal browser menu elsewhere
        e.preventDefault();
        openIssueMenu(view, pos, { x: e.clientX, y: e.clientY });
        return true;
      },
    }),
    Prec.high(keymap.of([{ key: 'Mod-.', preventDefault: true, run: (view) => { openIssueMenu(view, view.state.selection.main.head); return true; } }])),
  ];
}
