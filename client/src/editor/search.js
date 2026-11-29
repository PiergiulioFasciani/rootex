// A compact find & replace bar for CodeMirror (replaces the default panel).
// Enter / Shift+Enter: next / previous · Esc: close · toggles for case, regex, whole word.
import {
  search, SearchQuery, setSearchQuery, getSearchQuery, findNext, findPrevious,
  replaceNext, replaceAll, closeSearchPanel, openSearchPanel,
} from '@codemirror/search';
import { EditorState } from '@codemirror/state';
import { runScopeHandlers } from '@codemirror/view';
import { h, icon } from '../dom.js';

const MAX_COUNT = 5000;

function countMatches(state) {
  const query = getSearchQuery(state);
  if (!query.search || !query.valid) return { total: 0, current: 0 };
  const sel = state.selection.main;
  const cursor = query.getCursor(state);
  let total = 0;
  let current = 0;
  for (let r = cursor.next(); !r.done; r = cursor.next()) {
    total += 1;
    if (r.value.from === sel.from && r.value.to === sel.to) current = total;
    if (total >= MAX_COUNT) break;
  }
  return { total, current };
}

function createPanel(view) {
  let query = getSearchQuery(view.state);
  const readOnly = view.state.facet(EditorState.readOnly);

  const find = h('input', { class: 'rx-input', type: 'text', placeholder: 'Find', 'aria-label': 'Find', value: query.search, spellcheck: false });
  find.setAttribute('main-field', 'true');
  const replace = h('input', { class: 'rx-input', type: 'text', placeholder: 'Replace with', 'aria-label': 'Replace with', value: query.replace, spellcheck: false });
  const count = h('span', { class: 'rx-count', 'aria-live': 'polite' });

  const toggle = (label, title, key) => {
    const b = h('button', { class: 'rx-toggle', type: 'button', title, 'aria-label': title, 'aria-pressed': String(!!query[key]) }, label);
    b.addEventListener('click', () => { b.setAttribute('aria-pressed', String(b.getAttribute('aria-pressed') !== 'true')); commit(); find.focus(); });
    return b;
  };
  const caseBtn = toggle('Aa', 'Match case', 'caseSensitive');
  const regexBtn = toggle('.*', 'Regular expression', 'regexp');
  const wordBtn = toggle('W', 'Whole word', 'wholeWord');
  const btn = (name, title, run) => h('button', { class: 'rx-btn', type: 'button', title, 'aria-label': title, onclick: () => { run(view); refreshCount(); } }, icon(name, 15));

  const replaceRow = h('div', { class: 'rx-row', hidden: !query.replace || readOnly },
    h('span', { class: 'rx-spacer' }),
    replace,
    h('button', { class: 'rx-text-btn', type: 'button', onclick: () => { replaceNext(view); refreshCount(); } }, 'Replace'),
    h('button', { class: 'rx-text-btn', type: 'button', onclick: () => { replaceAll(view); refreshCount(); } }, 'Replace all'));
  const expand = h('button', {
    class: `rx-btn rx-expand ${replaceRow.hidden ? '' : 'open'}`, type: 'button', title: 'Toggle replace', 'aria-label': 'Toggle replace', hidden: readOnly,
    onclick: () => { replaceRow.hidden = !replaceRow.hidden; expand.classList.toggle('open', !replaceRow.hidden); (replaceRow.hidden ? find : replace).focus(); },
  }, icon('chevron', 14));

  const dom = h('div', { class: 'rx-search', role: 'search' },
    h('div', { class: 'rx-row' },
      expand,
      h('div', { class: 'rx-field' }, icon('search', 14), find, count),
      caseBtn, regexBtn, wordBtn,
      h('span', { class: 'rx-sep' }),
      btn('arrow-up', 'Previous match (Shift+Enter)', findPrevious),
      btn('arrow-down', 'Next match (Enter)', findNext),
      btn('x', 'Close (Esc)', closeSearchPanel)),
    replaceRow);

  function commit() {
    const q = new SearchQuery({
      search: find.value,
      replace: replace.value,
      caseSensitive: caseBtn.getAttribute('aria-pressed') === 'true',
      regexp: regexBtn.getAttribute('aria-pressed') === 'true',
      wholeWord: wordBtn.getAttribute('aria-pressed') === 'true',
    });
    if (!q.eq(query)) {
      query = q;
      view.dispatch({ effects: setSearchQuery.of(q) });
    }
  }

  function refreshCount() {
    const q = getSearchQuery(view.state);
    find.classList.toggle('invalid', !!q.search && !q.valid);
    if (!q.search) { count.textContent = ''; return; }
    if (!q.valid) { count.textContent = 'Invalid'; return; }
    const { total, current } = countMatches(view.state);
    count.textContent = total === 0 ? 'No results' : `${current || '–'} of ${total >= MAX_COUNT ? `${MAX_COUNT}+` : total}`;
    dom.classList.toggle('no-results', total === 0);
  }

  find.addEventListener('input', () => { commit(); refreshCount(); });
  replace.addEventListener('input', commit);
  const showReplace = () => {
    if (readOnly) return;
    replaceRow.hidden = false;
    expand.classList.add('open');
    replace.focus();
    replace.select();
  };
  const onKey = (e) => {
    const mod = e.ctrlKey || e.metaKey;
    if (mod && e.key.toLowerCase() === 'h') { e.preventDefault(); showReplace(); return; }
    if (mod && e.key.toLowerCase() === 'f') { e.preventDefault(); find.focus(); find.select(); return; }
    if (e.key === 'Enter') {
      e.preventDefault();
      if (e.target === replace) replaceNext(view);
      else if (e.shiftKey) findPrevious(view); else findNext(view);
      refreshCount();
    } else if (e.key === 'Escape') {
      e.preventDefault();
      closeSearchPanel(view);
      view.focus();
    }
  };
  find.addEventListener('keydown', onKey);
  replace.addEventListener('keydown', onKey);
  // Keys pressed anywhere in the bar (e.g. on a button): Esc closes, Ctrl+H opens replace,
  // and CodeMirror's own search shortcuts (F3, Ctrl+G…) keep working.
  dom.addEventListener('keydown', (e) => {
    if (e.defaultPrevented) return;
    const mod = e.ctrlKey || e.metaKey;
    if (e.key === 'Escape') { e.preventDefault(); closeSearchPanel(view); view.focus(); return; }
    if (mod && e.key.toLowerCase() === 'h') { e.preventDefault(); showReplace(); return; }
    if (runScopeHandlers(view, e, 'search-panel')) e.preventDefault();
  });

  return {
    dom,
    top: true,
    mount() { find.select(); refreshCount(); },
    update(u) {
      for (const tr of u.transactions) {
        for (const effect of tr.effects) {
          if (effect.is(setSearchQuery) && !effect.value.eq(query)) {
            query = effect.value;
            find.value = query.search;
            replace.value = query.replace;
            caseBtn.setAttribute('aria-pressed', String(query.caseSensitive));
            regexBtn.setAttribute('aria-pressed', String(query.regexp));
            wordBtn.setAttribute('aria-pressed', String(query.wholeWord));
          }
        }
      }
      if (u.docChanged || u.selectionSet || u.transactions.some((tr) => tr.effects.some((e) => e.is(setSearchQuery)))) refreshCount();
    },
  };
}

/** The search extension: our panel on top, with Mod-h opening it straight into replace mode. */
export function searchExtension() {
  return search({ top: true, createPanel });
}

export function openReplace(view) {
  openSearchPanel(view);
  const panel = view.dom.querySelector('.rx-search');
  const row = panel?.querySelectorAll('.rx-row')[1];
  if (row && !view.state.facet(EditorState.readOnly)) {
    row.hidden = false;
    panel.querySelector('.rx-expand')?.classList.add('open');
    row.querySelector('input')?.focus();
  }
  return true;
}
