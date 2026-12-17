// The project workspace: file tree, collaborative editor, PDF preview, issues and chat.
import * as Y from 'yjs';
import { WebsocketProvider } from 'y-websocket';
import { h, clear, icon, avatar, toast, menu, modal, promptDialog, confirmDialog, ROLE_LABELS } from '../dom.js';
import { api, session, wsUrl } from '../api.js';
import { navigate } from '../main.js';
import { userMenuButton } from '../pages/common.js';
import { createEditor } from './cm.js';
import { openSearchPanel } from '@codemirror/search';
import { openTableEditor, findTableAt } from './table-editor.js';
import { openFigureEditor } from './figure-editor.js';
import { ProjectSearch } from './project-search.js';
import { ReviewPanel } from './review-panel.js';
import { SlidesPanel } from './slides.js';
import { findFigureAt } from './figure-latex.js';
import { historyDialog } from './history.js';
import { splitDialog } from './split.js';
import { sectionPath } from './latex-structure.js';
import { foldAll, unfoldAll } from '@codemirror/language';
import { latexCompletions } from './completions.js';
import { typingPrefs } from './latex-editing.js';
import { shortcutsDialog } from './shortcuts.js';
import { formattingToolbar } from './toolbar.js';
import { FileTree } from './filetree.js';
import { PdfViewer } from './pdfviewer.js';
import { issueCounts, renderIssues, ChatPanel } from './panels.js';
import { shareDialog } from './share.js';
import { spellChecker } from './spell.js';
import { grammar } from './grammar.js';
import { LANG_NAMES } from './issues.js';
import { wordCountDialog, fetchCount } from './wordcount.js';

const ENGINE_LABELS = { pdflatex: 'pdfLaTeX', xelatex: 'XeLaTeX', lualatex: 'LuaLaTeX' };
const IMAGE_RE = /\.(png|jpe?g|gif|webp|svg)$/i;

export async function renderProject(root, projectId) {
  let project;
  let languages = {};
  try {
    ({ project, languages } = await api.get(`/api/projects/${projectId}`));
  } catch (err) {
    toast(err.message, 'error', 5000);
    navigate('/', { replace: true });
    return;
  }

  const me = session.user;
  const state = {
    files: [],
    current: null, // { path, doc, provider, editor, isText }
    lastResult: null,
    symbols: { labels: [], citations: [] },
    presence: [],
    compiling: false,
    compileQueued: false,
    autoCompile: localStorage.getItem('rootex.autocompile') === '1',
    spell: localStorage.getItem('rootex.spell') !== '0',
    outline: [],
    hereKey: '',
    destroyed: false,
  };
  const canEdit = () => ['owner', 'editor'].includes(project.role);
  const canSuggest = () => ['owner', 'editor', 'reviewer'].includes(project.role);
  // Editing or suggesting (track changes). Reviewers always suggest.
  let suggesting = localStorage.getItem(`rootex.suggesting.${projectId}`) === '1';
  const isSuggesting = () => project.role === 'reviewer' || (canEdit() && suggesting);

  // ------------------------------------------------------------------ layout

  const titleEl = h('button', { class: 'project-title', title: project.role === 'owner' ? 'Rename project' : project.name }, project.name);
  titleEl.addEventListener('click', async () => {
    if (project.role !== 'owner') return;
    const name = await promptDialog('Rename project', { label: 'Project name', value: project.name, okLabel: 'Rename' });
    if (name) await api.patch(`/api/projects/${project.id}`, { name }).catch((e) => toast(e.message, 'error'));
  });
  const roleBadge = h('span', { class: 'role-badge' });
  const presenceEl = h('div', { class: 'presence' });
  const shareBtn = h('button', { class: 'btn', title: 'Share this project', onclick: () => shareDialog(project) }, icon('users'), h('span', { class: 'lbl' }, 'Share'));
  const historyBtn = h('button', { class: 'btn', title: 'Versions of this project: compare and restore', onclick: () => openHistory() }, icon('history'), h('span', { class: 'lbl' }, 'History'));
  const toolbar = formattingToolbar(() => (canEdit() ? state.current?.editor : null), { onTable: () => openTable(), onFigure: () => openFigure(), projectId });
  function openTable() {
    const c = state.current;
    if (!c?.editor || !canEdit()) return;
    openTableEditor({ view: c.editor.view, projectId: project.id, mainFile: project.mainFile, currentPath: c.path });
  }

  // Insert a new image, or edit the one around the cursor.
  function openFigure(dropped = []) {
    const c = state.current;
    if (!c?.editor || !canEdit() || !c.editor.isLatex) return;
    const view = c.editor.view;
    const head = view.state.selection.main.head;
    const from = Math.max(0, head - 20000);
    const found = dropped.length ? null : findFigureAt(view.state.sliceDoc(from, Math.min(view.state.doc.length, head + 20000)), head - from);
    openFigureEditor({
      projectId: project.id,
      files: state.files.filter((f) => f.type === 'file').map((f) => f.path),
      initial: found?.figure || null,
      range: found ? { from: from + found.from, to: from + found.to } : null,
      dropped,
      insert: (latex, range) => insertBlock(view, latex, range),
    });
  }

  // Replace a range, or put a block on its own line(s) after the cursor's line.
  function insertBlock(view, latex, range) {
    if (range && view.state.sliceDoc(range.from, range.to).length) {
      view.dispatch({ changes: { from: range.from, to: range.to, insert: latex }, selection: { anchor: range.from + latex.length }, userEvent: 'input.figure', scrollIntoView: true });
    } else {
      let line = view.state.doc.lineAt(view.state.selection.main.head);
      // Figures can't go inside an abstract, list, table or another figure: put them after it.
      if (/^\\begin\{(figure|wrapfigure)/.test(latex)) {
        const before = view.state.sliceDoc(0, line.to);
        const stack = [];
        for (const m of before.matchAll(/\\(begin|end)\{([^}]+)\}/g)) {
          if (m[1] === 'begin') stack.push({ env: m[2], at: m.index });
          else if (stack.length && stack[stack.length - 1].env === m[2]) stack.pop();
        }
        const outer = stack.find((e) => e.env !== 'document');
        if (outer) {
          const close = view.state.doc.toString().indexOf(`\\end{${outer.env}}`, line.from);
          if (close >= 0) line = view.state.doc.lineAt(close);
        }
      }
      const indent = line.text.match(/^\s*/)[0];
      const block = latex.split('\n').map((l) => indent + l).join('\n');
      const blank = line.text.trim() === '';
      const nextBlank = line.number >= view.state.doc.lines || view.state.doc.line(line.number + 1).text.trim() === '';
      const insert = `${blank ? '' : '\n\n'}${block}${nextBlank ? '' : '\n'}`;
      const at = blank ? line.from : line.to;
      view.dispatch({ changes: { from: at, to: blank ? line.to : at, insert }, selection: { anchor: at + insert.length }, userEvent: 'input.figure', scrollIntoView: true });
    }
    view.focus();
  }

  const treeEl = h('div', { class: 'tree-scroll' });
  const chatEl = h('div', { class: 'chat' });
  const sideTabs = h('div', { class: 'side-tabs', role: 'tablist' });
  const fileActions = h('div', { class: 'side-actions' },
    h('button', { class: 'icon-btn', title: 'New file', 'aria-label': 'New file', onclick: () => newItem('file', '') }, icon('file-plus')),
    h('button', { class: 'icon-btn', title: 'New folder', 'aria-label': 'New folder', onclick: () => newItem('dir', '') }, icon('folder-plus')),
    h('button', { class: 'icon-btn', title: 'Upload files', 'aria-label': 'Upload files', onclick: () => pickUpload('') }, icon('upload')));
  const outlineList = h('div', { class: 'outline-list', role: 'tree', 'aria-label': 'Document outline' });
  let outlineOpen = localStorage.getItem('rootex.outline') !== '0';
  const outlineToggle = h('button', { class: `outline-head ${outlineOpen ? 'open' : ''}`, 'aria-expanded': String(outlineOpen) },
    icon('chevron', 12), 'Outline', h('span', { class: 'muted small outline-hint' }, 'click to jump'));
  const outlineSection = h('div', { class: `outline ${outlineOpen ? '' : 'closed'}` }, outlineToggle, outlineList);
  outlineToggle.addEventListener('click', () => {
    outlineOpen = !outlineOpen;
    localStorage.setItem('rootex.outline', outlineOpen ? '1' : '0');
    outlineSection.classList.toggle('closed', !outlineOpen);
    outlineToggle.classList.toggle('open', outlineOpen);
    outlineToggle.setAttribute('aria-expanded', String(outlineOpen));
  });
  const filesPanel = h('div', { class: 'side-panel' }, fileActions, treeEl, outlineSection);
  const chatPanelEl = h('div', { class: 'side-panel', hidden: true }, chatEl);
  const searchPanelEl = h('div', { class: 'side-panel', hidden: true });
  const reviewPanelEl = h('div', { class: 'side-panel', hidden: true });
  const side = h('aside', { class: 'side' }, sideTabs, filesPanel, searchPanelEl, reviewPanelEl, chatPanelEl);

  const fileLabel = h('nav', { class: 'crumbs', 'aria-label': 'Current file' });
  const syncStatus = h('span', { class: 'sync-status' });
  const cursorInfo = h('span', { class: 'status-item st-cursor' });
  const wordInfo = h('span', { class: 'status-item muted st-file', title: 'Approximate words in the open file only' });
  const editorHost = h('div', { class: 'editor-host' });
  const tableChip = h('button', { class: 'status-chip', hidden: true, onclick: () => openTable(), title: 'Open this table in the visual editor' }, icon('table', 13), 'Edit table');
  const figureChip = h('button', { class: 'status-chip', hidden: true, onclick: () => openFigure(), title: 'Open this image in the image editor' }, icon('image', 13), 'Edit image');
  let fontSize = Number(localStorage.getItem('rootex.fontsize')) || 14;
  const applyFont = () => {
    editorHost.style.setProperty('--editor-font-size', `${fontSize}px`);
    localStorage.setItem('rootex.fontsize', String(fontSize));
    state.current?.editor?.view.requestMeasure();
  };
  const fontBtn = (name, title, delta) => h('button', {
    class: 'icon-btn small', title, 'aria-label': title,
    onclick: () => { fontSize = Math.max(11, Math.min(22, fontSize + delta)); applyFont(); },
  }, icon(name, 15));
  // ---------------------------------------------------------------- writing aids
  spellChecker.setEnabled(state.spell);
  const applyLang = () => { spellChecker.setLang(project.spellLang); grammar.setLang(project.spellLang); drawLangChip(); };
  const spellBtn = h('button', {
    class: `icon-btn small ${state.spell ? 'on' : ''}`, title: 'Spelling and grammar', 'aria-label': 'Spelling and grammar', 'aria-haspopup': 'menu',
  }, icon('spell', 16));
  spellBtn.addEventListener('click', () => writingMenu(spellBtn));
  const langChip = h('button', { class: 'status-item status-btn st-lang', title: 'Language for spelling and grammar' });
  langChip.addEventListener('click', () => writingMenu(langChip));
  function drawLangChip() {
    const name = LANG_NAMES[project.spellLang] || project.spellLang;
    const bits = [state.spell ? name : `${name} · spelling off`];
    if (grammar.serverEnabled && grammar.userEnabled) bits.push('grammar');
    langChip.textContent = bits.join(' + ');
    spellBtn.classList.toggle('on', state.spell);
  }
  function setLanguage(lang) {
    api.patch(`/api/projects/${project.id}`, { spellLang: lang })
      .then(({ project: p }) => { Object.assign(project, { spellLang: p.spellLang, spellLangAuto: p.spellLangAuto }); applyLang(); })
      .catch((e) => toast(e.message, 'error'));
  }
  function writingMenu(anchor) {
    const items = [
      { label: `${state.spell ? '✓ ' : ''}Check spelling`, onClick: () => {
        state.spell = !state.spell;
        localStorage.setItem('rootex.spell', state.spell ? '1' : '0');
        spellChecker.setEnabled(state.spell);
        drawLangChip();
      } },
      grammar.serverEnabled
        ? { label: `${grammar.userEnabled ? '✓ ' : ''}Check grammar and style`, onClick: () => { grammar.setUserEnabled(!grammar.userEnabled); drawLangChip(); } }
        : { label: 'Grammar checking is off on this server', disabled: true, onClick: () => {} },
      grammar.ignoredRules.size > 0 && { label: `Show ${grammar.ignoredRules.size} hidden kind${grammar.ignoredRules.size === 1 ? '' : 's'} of issue again`, onClick: () => {
        grammar.ignoredRules.clear(); localStorage.removeItem('rootex.grammar.ignoredRules'); grammar.changed();
      } },
      '-',
      { header: canEdit() ? 'Document language (for everyone)' : `Document language: ${LANG_NAMES[project.spellLang] || project.spellLang}` },
    ];
    if (canEdit()) {
      items.push({ label: `${project.spellLangAuto ? '✓ ' : ''}Automatic (from \\usepackage[…]{babel})`, onClick: () => setLanguage(null) });
      for (const [code, name] of Object.entries(languages)) {
        items.push({ label: `${!project.spellLangAuto && project.spellLang === code ? '✓ ' : ''}${name}`, onClick: () => setLanguage(code) });
      }
    }
    items.push('-', { label: 'Tip: right-click an underlined word, or press Ctrl+.', disabled: true, onClick: () => {} });
    menu(anchor, items.filter(Boolean));
  }

  // ---------------------------------------------------------------- word count
  const wcChip = h('button', { class: 'status-item status-btn wc-chip', title: 'Word count for the whole document — click for the full report' }, '… words');
  let wcTimer = null;
  const outlineForWc = () => state.outline;
  async function refreshWordCount() {
    if (state.destroyed) return;
    try {
      const r = await fetchCount(project.id, project.wordCount);
      const unit = { words: 'words', chars: 'characters', chars_ws: 'characters' }[r.unit];
      const lim = project.wordCount.limit;
      wcChip.textContent = lim ? `${r.total_words.toLocaleString()} / ${lim.toLocaleString()} ${unit}` : `${r.total_words.toLocaleString()} ${unit}`;
      wcChip.classList.toggle('over', !!lim && r.total_words > lim);
      wcChip.classList.toggle('near', !!lim && r.total_words <= lim && r.total_words > 0.9 * lim);
    } catch {
      wcChip.textContent = 'Word count';
    }
  }
  const scheduleWordCount = (ms = 3000) => { clearTimeout(wcTimer); wcTimer = setTimeout(refreshWordCount, ms); };
  wcChip.addEventListener('click', () => wordCountDialog({
    project, canEdit: canEdit(), outline: outlineForWc(), jumpTo: (f, l) => jumpTo(f, l),
    onSettings: (ws) => { project.wordCount = ws; refreshWordCount(); },
  }));

  const moreBtn = h('button', { class: 'icon-btn small', title: 'More', 'aria-label': 'More editor actions' }, icon('more', 15));
  moreBtn.addEventListener('click', () => {
    const ed = state.current?.editor;
    const prefs = typingPrefs.get();
    menu(moreBtn, [
      { label: 'Split sections into files…', icon: 'scissors', disabled: !ed?.isLatex || !canEdit(), onClick: () => openSplit() },
      { label: 'Tidy up layout (Shift+Alt+F)', icon: 'wand', disabled: !ed?.isLatex || !canEdit(), onClick: () => runTidy() },
      '-',
      { label: 'Collapse all sections', icon: 'fold-all', disabled: !ed, onClick: () => foldAll(ed.view) },
      { label: 'Expand everything', icon: 'unfold-all', disabled: !ed, onClick: () => unfoldAll(ed.view) },
      '-',
      { header: 'Typing helpers' },
      { label: 'Close environments, continue lists', hint: 'Enter after \\begin{…}, new \\item on Enter', checked: prefs.environments, onClick: () => typingPrefs.set('environments', !prefs.environments) },
      { label: 'Pair $ $, \\[ \\] and \\( \\)', checked: prefs.pairs, onClick: () => typingPrefs.set('pairs', !prefs.pairs) },
      { label: 'Escape % & # _ $ in pasted text', checked: prefs.pasteEscape, onClick: () => typingPrefs.set('pasteEscape', !prefs.pasteEscape) },
      '-',
      { label: 'Keyboard shortcuts…', icon: 'keyboard', onClick: () => shortcutsDialog() },
    ]);
  });
  const modeBtn = h('button', { class: 'mode-btn', type: 'button', 'aria-haspopup': 'menu' });
  function drawMode() {
    const mode = !canSuggest() ? 'viewing' : isSuggesting() ? 'suggesting' : 'editing';
    clear(modeBtn, icon({ editing: 'edit', suggesting: 'suggest', viewing: 'eye' }[mode], 14), h('span', { class: 'lbl' }, { editing: 'Editing', suggesting: 'Suggesting', viewing: 'Viewing' }[mode]), canEdit() ? icon('chevron-down', 11) : null);
    modeBtn.className = `mode-btn mode-${mode}`;
    modeBtn.title = { editing: 'Your edits change the text directly', suggesting: 'Your edits become suggestions that can be accepted or rejected', viewing: 'You can read and follow along' }[mode];
    modeBtn.disabled = !canEdit();
    editorHost.classList.toggle('suggesting', mode === 'suggesting');
  }
  modeBtn.addEventListener('click', () => {
    menu(modeBtn, [
      { label: 'Editing', hint: 'change the text directly', checked: !suggesting, onClick: () => setSuggesting(false) },
      { label: 'Suggesting', hint: 'track changes', checked: suggesting, onClick: () => setSuggesting(true) },
    ]);
  });
  function setSuggesting(on) {
    suggesting = on;
    localStorage.setItem(`rootex.suggesting.${projectId}`, on ? '1' : '0');
    state.current?.editor?.setSuggesting(isSuggesting());
    drawMode();
    toast(on ? 'Suggesting: your edits are tracked for others to accept or reject' : 'Editing: your edits change the text directly');
  }
  const editorTools = h('div', { class: 'pane-tools' },
    modeBtn,
    h('span', { class: 'tool-sep' }),
    h('button', { class: 'tool-text-btn', title: 'Show this spot in the PDF (or double-click the PDF to jump back here)', onclick: () => syncToPdf(false) }, icon('target', 14), h('span', { class: 'lbl' }, 'Find in PDF')),
    h('button', { class: 'tool-text-btn', title: 'Tidy up indentation, blank lines and table columns (Shift+Alt+F)', onclick: () => runTidy() }, icon('wand', 14), h('span', { class: 'lbl' }, 'Tidy up')),
    h('span', { class: 'tool-sep' }),
    spellBtn,
    h('button', {
      class: 'icon-btn small', title: 'Find and replace (Ctrl+F)', 'aria-label': 'Find and replace',
      onclick: () => { const v = state.current?.editor?.view; if (v) { v.focus(); openSearchPanel(v); } },
    }, icon('search', 15)),
    fontBtn('text-smaller', 'Smaller text', -1),
    fontBtn('text-larger', 'Larger text', 1),
    moreBtn);
  const editorPane = h('section', { class: 'editor-pane' },
    h('div', { class: 'pane-bar' }, fileLabel, editorTools),
    editorHost,
    h('footer', { class: 'status-bar' }, syncStatus, h('span', { class: 'grow' }), tableChip, figureChip, langChip, wcChip, wordInfo, cursorInfo));
  applyFont();

  const compileBtn = h('button', { class: 'btn primary compile-btn', onclick: () => compile() }, icon('refresh'), h('span', { class: 'lbl' }, 'Recompile'));
  const compileMore = h('button', { class: 'btn primary compile-more', 'aria-label': 'Compile options' }, icon('chevron', 12));
  compileMore.addEventListener('click', () => compileMenu());
  const compileNote = h('span', { class: 'compile-note muted small' });
  const pdfTabBtn = h('button', { class: 'ptab active', onclick: () => showPreviewTab('pdf') }, 'PDF');
  const issuesTabBtn = h('button', { class: 'ptab', onclick: () => showPreviewTab('issues') }, 'Issues');
  const slidesTabBtn = h('button', { class: 'ptab', hidden: true, onclick: () => showPreviewTab('slides') }, 'Slides');
  const slidesHost = h('div', { class: 'slides-host', hidden: true });
  const pdfHost = h('div', { class: 'pdf-host' });
  const issuesHost = h('div', { class: 'issues', hidden: true });
  const viewer = new PdfViewer(pdfHost);
  const previewPane = h('section', { class: 'preview-pane' },
    h('div', { class: 'pane-bar' },
      h('div', { class: 'split-btn' }, compileBtn, compileMore),
      compileNote,
      h('div', { class: 'grow' }),
      h('div', { class: 'ptabs' }, slidesTabBtn, pdfTabBtn, issuesTabBtn),
      viewer.controls,
      h('a', { class: 'icon-btn', href: `/api/projects/${project.id}/output/pdf?download=1`, title: 'Download PDF', 'aria-label': 'Download PDF' }, icon('download'))),
    pdfHost, slidesHost, issuesHost);

  const split1 = h('div', { class: 'splitter', role: 'separator', 'aria-label': 'Resize file panel' });
  const split2 = h('div', { class: 'splitter', role: 'separator', 'aria-label': 'Resize preview' });
  const main = h('div', { class: 'ide-main' }, side, split1, editorPane, split2, previewPane);
  const layoutBtn = h('button', { class: 'icon-btn', title: 'Show/hide PDF', 'aria-label': 'Show or hide PDF', onclick: () => togglePreview() }, icon('layout'));

  clear(root, h('div', { class: 'ide' },
    h('header', { class: 'ide-top' },
      h('a', { href: '/', 'data-link': true, class: 'icon-btn', title: 'All projects', 'aria-label': 'All projects' }, icon('back')),
      h('img', { src: '/brand/rootex-mark.svg', class: 'ide-logo', alt: '' }),
      titleEl, roleBadge,
      h('div', { class: 'toolbar-wrap' }, toolbar),
      presenceEl, layoutBtn, historyBtn, shareBtn, userMenuButton()),
    main));

  setupSplitters(main, split1, split2);
  const tree = new FileTree(treeEl, { onOpen: (p) => openFile(p), onAction: fileAction });
  const chat = new ChatPanel(chatEl, { me, send: (body) => sendEvent({ type: 'chat', body }) });
  const review = new ReviewPanel(reviewPanelEl, {
    projectId: project.id, me, role: () => project.role,
    view: () => state.current?.editor?.view || null,
    path: () => state.current?.path || null,
    show: () => { if (sideTab !== 'review') setSideTab('review'); },
    jump: async (path, _from, _to, then) => {
      if (state.current?.path !== path) await openFile(path);
      const tryIt = (n) => (state.current?.editor ? then?.() : n > 0 && setTimeout(() => tryIt(n - 1), 150));
      tryIt(20);
    },
  });
  const projectSearch = new ProjectSearch(searchPanelEl, {
    projectId: project.id, canEdit: () => canEdit(),
    open: (m) => jumpTo(m.path, m.line, m.col, m.length),
  });
  let sideTab = 'files';

  function drawSideTabs() {
    const tab = (id, ic, label, title, badge) => h('button', { class: `stab ${sideTab === id ? 'active' : ''}`, onclick: () => setSideTab(id), title: title || label, 'aria-label': label },
      icon(ic, 14), h('span', { class: 'lbl' }, label), badge > 0 && h('span', { class: 'badge' }, badge));
    clear(sideTabs,
      tab('files', 'folder', 'Files'),
      tab('search', 'search', 'Search', 'Search all files (Ctrl+Shift+F)'),
      tab('review', 'comment', 'Review', 'Comments and suggestions', review?.unread),
      tab('chat', 'chat', 'Chat', 'Chat', chat.unread));
  }
  function setSideTab(tab) {
    sideTab = tab;
    filesPanel.hidden = tab !== 'files';
    chatPanelEl.hidden = tab !== 'chat';
    searchPanelEl.hidden = tab !== 'search';
    reviewPanelEl.hidden = tab !== 'review';
    if (tab === 'review') { review.unread = 0; review.draw(); }
    if (tab === 'chat') { chat.unread = 0; setTimeout(() => chat.input.focus(), 0); }
    if (tab === 'search') projectSearch.focus(state.current?.editor?.hasSelection() ? state.current.editor.selectedText() : '');
    drawSideTabs();
  }
  drawSideTabs();

  function applyRole() {
    roleBadge.hidden = canEdit();
    roleBadge.textContent = `${ROLE_LABELS[project.role]} · ${project.role === 'reviewer' ? 'suggestions only' : 'read-only'}`;
    toolbar.classList.toggle('disabled', !canEdit());
    fileActions.hidden = !canEdit();
    state.current?.editor?.setReadOnly(!canSuggest());
    state.current?.editor?.setSuggesting(isSuggesting());
    drawMode();
    tree.update({ canEdit: canEdit() });
    review?.draw();
  }
  document.title = `${project.name} · RooTeX`;

  // ------------------------------------------------------------------ events socket

  let eventsWs = null;
  let retry = 0;
  function connectEvents() {
    if (state.destroyed) return;
    eventsWs = new WebSocket(wsUrl(`/ws/events/${project.id}`));
    eventsWs.onopen = () => {
      retry = 0;
      if (state.current) sendEvent({ type: 'open-file', path: state.current.path });
    };
    eventsWs.onmessage = (e) => onEvent(JSON.parse(e.data));
    eventsWs.onclose = (e) => {
      if (state.destroyed || e.code === 4003 || e.code === 4004) return;
      setTimeout(connectEvents, Math.min(10_000, 500 * 2 ** retry++));
    };
  }
  function sendEvent(msg) {
    if (eventsWs?.readyState === 1) eventsWs.send(JSON.stringify(msg));
  }

  async function onEvent(msg) {
    switch (msg.type) {
      case 'presence': state.presence = msg.users; drawPresence(); break;
      case 'chat': chat.add(msg.message); if (sideTab !== 'chat') drawSideTabs(); break;
      case 'comments':
        await review.load();
        if (msg.by !== me.id && sideTab !== 'review') { review.unread += 1; drawSideTabs(); }
        break;
      case 'tree': {
        if (msg.renamed && state.current) {
          const { from, to } = msg.renamed;
          const cur = state.current.path;
          if (cur === from || cur.startsWith(from + '/')) { await refreshFiles(); return openFile(to + cur.slice(from.length)); }
        }
        if (msg.deleted && state.current && (state.current.path === msg.deleted || state.current.path.startsWith(msg.deleted + '/'))) {
          closeCurrent();
          showPlaceholder('This file was deleted.');
        }
        if (msg.updated && state.current && !state.current.isText && state.current.path === msg.updated) openFile(msg.updated);
        refreshFiles();
        scheduleOutline(600);
        scheduleWordCount(1000);
        break;
      }
      case 'project':
        Object.assign(project, Object.fromEntries(Object.entries(msg.project).filter(([, v]) => v !== undefined)));
        titleEl.textContent = project.name;
        document.title = `${project.name} · RooTeX`;
        tree.update({ mainFile: project.mainFile });
        if (state.current) drawCrumbs(state.current.path);
        scheduleOutline(300);
        if (msg.project.spellLang !== undefined) applyLang();
        if (msg.project.wordCount !== undefined || msg.project.mainFile !== undefined) scheduleWordCount(200);
        break;
      case 'role':
        if (msg.userId === me.id) {
          project.role = msg.role;
          applyRole();
          toast(`Your access is now: ${ROLE_LABELS[msg.role]}`);
        }
        break;
      case 'compiling':
        if (msg.by.id !== me.id) compileNote.textContent = `${msg.by.name} is compiling…`;
        break;
      case 'tex-installing':
        compileNote.textContent = `Installing LaTeX package${msg.packages.length === 1 ? '' : 's'}: ${msg.packages.join(', ')}…`;
        toast(`Installing ${msg.packages.join(', ')} — LaTeX packages are added the first time a document needs them.`, 'info', 5000);
        break;
      case 'tex-installed':
        compileNote.textContent = 'Packages installed, compiling again…';
        break;
      case 'compiled':
        if (msg.by.id !== me.id) {
          compileNote.textContent = `Updated by ${msg.by.name}`;
          if (msg.pdf) { state.lastResult = { ...(state.lastResult || {}), ts: msg.ts }; viewer.load(pdfUrl(msg.ts)); refreshSlides(); }
        }
        break;
      case 'kicked':
        toast(`You no longer have access to this project (${msg.reason}).`, 'error', 6000);
        navigate('/', { replace: true });
        break;
      default: break;
    }
  }

  function drawPresence() {
    const others = state.presence.filter((u) => u.id !== me.id);
    clear(presenceEl, others.slice(0, 5).map((u) => {
      const a = avatar(u, 28);
      a.title = `${u.name}${u.file ? ` — editing ${u.file}` : ''}`;
      a.style.cursor = u.file ? 'pointer' : 'default';
      a.addEventListener('click', () => u.file && openFile(u.file));
      return a;
    }), others.length > 5 && h('span', { class: 'avatar ghost' }, `+${others.length - 5}`));
    const viewers = {};
    for (const u of others) if (u.file) (viewers[u.file] ||= []).push(u);
    tree.update({ viewers });
  }

  // ------------------------------------------------------------------ files

  async function refreshFiles() {
    const { files, mainFile } = await api.get(`/api/projects/${project.id}/files`);
    state.files = files;
    project.mainFile = mainFile;
    tree.update({ files, mainFile, active: state.current?.path ?? null });
  }

  function closeCurrent() {
    const c = state.current;
    if (!c) return;
    c.editor?.destroy();
    c.provider?.destroy();
    c.doc?.destroy();
    state.current = null;
  }

  function showPlaceholder(text) {
    clear(editorHost, h('div', { class: 'placeholder' }, h('p', {}, text)));
    clear(fileLabel);
    syncStatus.textContent = '';
    cursorInfo.textContent = '';
    wordInfo.textContent = '';
    tree.update({ active: null });
  }

  // ------------------------------------------------------------------ Ctrl+click on \ref, \cite, \input…
  async function openAndFind(path, find) {
    if (state.current?.path !== path) await openFile(path);
    for (let i = 0; i < 40 && !(state.current?.path === path && state.current.editor); i++) await new Promise((r) => setTimeout(r, 100));
    const ed = state.current?.editor;
    if (!ed) return false;
    const text = ed.view.state.doc.toString();
    const m = find instanceof RegExp ? find.exec(text) : (() => { const i = text.indexOf(find); return i < 0 ? null : { index: i, 0: find }; })();
    if (!m) return false;
    const line = ed.view.state.doc.lineAt(m.index);
    ed.gotoLine(line.number, m.index - line.from, m[0].length);
    return true;
  }

  async function followReference(ref) {
    const files = state.files.filter((f) => f.type === 'file').map((f) => f.path);
    const esc = (x) => x.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    if (ref.kind === 'file') {
      const from = state.current?.path || '';
      const dir = from.includes('/') ? from.slice(0, from.lastIndexOf('/') + 1) : '';
      const name = ref.name.replace(/^\.\//, '');
      const exts = ref.command.startsWith('includegraphics') ? ['', '.pdf', '.png', '.jpg', '.jpeg', '.eps'] : ref.command.startsWith('bibliography') || ref.command === 'addbibresource' ? ['', '.bib'] : ['', '.tex'];
      const found = exts.flatMap((e) => [name + e, dir + name + e]).find((c) => files.includes(c));
      if (!found) return toast(`There is no file “${ref.name}” in this project.`, 'error');
      return openFile(found);
    }
    if (ref.kind === 'label') {
      const defs = (state.symbols.labels || []).filter((l) => l.label === ref.name);
      const order = [...new Set([...defs.map((d) => d.file), state.current?.path].filter(Boolean))];
      for (const f of order) if (await openAndFind(f, new RegExp(`\\\\label\\{${esc(ref.name)}\\}`))) return;
      return toast(`There is no \\label{${ref.name}} in the project.`, 'error');
    }
    const entry = (state.symbols.citations || []).find((c) => c.key === ref.name);
    const order = [...new Set([entry?.file, ...files.filter((f) => f.endsWith('.bib'))].filter(Boolean))];
    for (const f of order) if (await openAndFind(f, new RegExp(`@\\w+\\s*\\{\\s*${esc(ref.name)}\\s*,`))) return;
    toast(`There is no entry “${ref.name}” in the project’s .bib files.`, 'error');
  }

  async function openFile(path) {
    const entry = state.files.find((f) => f.path === path && f.type === 'file');
    if (!entry) return;
    // On narrow windows only one pane shows: opening a file brings the editor forward.
    if (matchMedia('(max-width: 900px)').matches && !main.classList.contains('no-preview')) main.classList.add('no-preview');
    closeCurrent();
    localStorage.setItem(`rootex.lastfile.${project.id}`, path);
    tree.update({ active: path });
    drawCrumbs(path);
    sendEvent({ type: 'open-file', path });

    if (!entry.text) {
      state.current = { path, isText: false };
      syncStatus.textContent = '';
      const url = `/api/projects/${project.id}/file?path=${encodeURIComponent(path)}&raw=1&t=${Date.now()}`;
      clear(editorHost, h('div', { class: 'binary-view' },
        IMAGE_RE.test(path) ? h('img', { src: url, alt: path }) : h('p', { class: 'muted' }, 'This file cannot be edited here.'),
        h('p', { class: 'muted small' }, `${(entry.size / 1024).toFixed(1)} KB`),
        h('a', { class: 'btn', href: `${url}&download=1` }, icon('download'), 'Download')));
      return;
    }

    const doc = new Y.Doc();
    const provider = new WebsocketProvider(wsUrl('/ws/doc'), `${project.id}/${encodeURIComponent(path)}`, doc, { disableBc: true });
    provider.awareness.setLocalStateField('user', { name: me.name, color: me.color, colorLight: me.color.replace('45%)', '45% / 0.18)') });
    const current = { path, doc, provider, isText: true, editor: null };
    state.current = current;
    clear(editorHost, h('div', { class: 'placeholder' }, h('p', { class: 'muted' }, 'Connecting…')));
    setSync('connecting');

    provider.on('status', ({ status }) => { if (state.current === current) setSync(status === 'connected' ? (canSuggest() ? 'saved' : 'readonly') : 'offline'); });
    provider.on('connection-close', (ev) => {
      // The server refused an edit (e.g. undoing a suggestion someone already accepted): reload its copy.
      if (ev?.code !== 4009 || state.current !== current) return;
      const line = current.editor?.view.state.doc.lineAt(current.editor.view.state.selection.main.head).number;
      toast('That change could not be applied: as a reviewer you can only make suggestions. The file was reloaded.', 'error', 6000);
      openFile(path).then(() => { if (line && state.current) state.current.pendingLine = line; });
    });
    provider.on('sync', (synced) => {
      if (!synced || state.current !== current || current.editor) return;
      clear(editorHost);
      current.editor = createEditor({
        parent: editorHost,
        ytext: doc.getText('content'),
        awareness: provider.awareness,
        readOnly: !canSuggest(),
        isLatex: /\.(tex|sty|cls|ltx|bbx|cbx|dtx)$/i.test(path),
        review: {
          me, suggesting: isSuggesting(), canComment: () => canSuggest(), canDecide: () => canEdit(),
          onComment: (view) => review.startComment(view),
          onOpenThread: (id) => review.openThread(id),
          onOpenSuggestion: () => { if (sideTab !== 'review') setSideTab('review'); },
        },
        completionSource: latexCompletions(() => ({ ...state.symbols, files: state.files.filter((f) => f.type === 'file').map((f) => f.path) })),
        onCompile: () => compile(),
        onLocalEdit: () => onLocalEdit(),
        onImageFiles: (files) => openFigure(files),
        onFollow: (ref) => followReference(ref),
        symbols: () => state.symbols,
        onNotice: (text) => toast(text, 'info', 6000),
        onUpdate: (view, docChanged) => {
          updateStatus(view, docChanged);
          if (sideTab === 'review') scheduleReviewDraw();
          if (path === project.mainFile && !slidesTabBtn.hidden) slides.onEdit(view, docChanged);
        },
      });
      if (current.pendingLine) current.editor.gotoLine(current.pendingLine, current.pendingCol || 0, current.pendingLength || 0);
      current.editor.view.focus();
      review.fileChanged();
    });
    // Saving status: Yjs updates are sent immediately; show "Saving" briefly after edits.
    doc.on('update', (_u, origin) => {
      if (origin !== provider && state.current === current && provider.wsconnected && canSuggest()) {
        setSync('saving');
        clearTimeout(current.savedTimer);
        current.savedTimer = setTimeout(() => provider.wsconnected && setSync('saved'), 1200);
      }
    });
  }

  const sectionCrumbs = h('span', { class: 'section-crumbs', 'aria-label': 'Current section' });
  function drawCrumbs(path) {
    const parts = path.split('/');
    const name = parts.pop();
    clear(fileLabel,
      parts.map((p) => [h('span', { class: 'crumb' }, p), h('span', { class: 'crumb-sep', 'aria-hidden': 'true' }, '/')]),
      h('span', { class: 'crumb current' }, icon('file', 14), name),
      path === project.mainFile && h('span', { class: 'main-pill', title: 'This is the document that gets compiled' }, 'Main'),
      sectionCrumbs);
    state.hereKey = '';
  }

  /** "You are here": section path in the top bar, highlighted entry in the outline. */
  function updateHere(view) {
    const c = state.current;
    if (!c?.editor?.isLatex) { clear(sectionCrumbs); markOutline(null); return; }
    const path = sectionPath(view.state, view.state.selection.main.head);
    const key = path.map((p) => `${p.line}:${p.title}`).join('|');
    if (key === state.hereKey) return;
    state.hereKey = key;
    const num = (hd) => state.outline.find((o) => o.file === c.path && o.line === hd.line)?.number || '';
    clear(sectionCrumbs, path.map((hd) => [
      h('span', { class: 'crumb-sep', 'aria-hidden': 'true' }, '›'),
      h('button', { class: 'crumb section', title: `Go to “${hd.title}”`, onclick: () => c.editor.gotoLine(hd.line) },
        num(hd) && h('span', { class: 'sec-num' }, num(hd)), hd.title),
    ]));
    const inner = path[path.length - 1];
    markOutline(inner ? { file: c.path, line: inner.line } : null);
  }

  // Bottom status bar: cursor position and an approximate word count of the prose.
  let wordsTimer = null;
  let reviewTimer = null;
  const scheduleReviewDraw = () => { clearTimeout(reviewTimer); reviewTimer = setTimeout(() => review.draw(), 250); };

  function updateStatus(view, docChanged) {
    const { head } = view.state.selection.main;
    const line = view.state.doc.lineAt(head);
    const sel = view.state.selection.main;
    const selected = sel.empty ? '' : ` (${sel.to - sel.from} selected)`;
    cursorInfo.textContent = `Ln ${line.number}, Col ${head - line.from + 1}${selected}`;
    updateHere(view);
    // Is the cursor inside a table? Look at a window around it to stay fast on long files.
    const from = Math.max(0, head - 20000);
    const inTable = !!findTableAt(view.state.sliceDoc(from, Math.min(view.state.doc.length, head + 20000)), head - from);
    const canEditTable = inTable && canEdit();
    tableChip.hidden = !canEditTable;
    toolbar.querySelector('.table-btn')?.classList.toggle('active', canEditTable);
    const inFigure = !inTable && canEdit() && state.current?.editor?.isLatex
      && !!findFigureAt(view.state.sliceDoc(from, Math.min(view.state.doc.length, head + 20000)), head - from);
    figureChip.hidden = !inFigure;
    toolbar.querySelector('.figure-btn')?.classList.toggle('active', inFigure);
    if (!docChanged) return;
    clearTimeout(wordsTimer);
    wordsTimer = setTimeout(() => {
      let text = view.state.doc.toString();
      const body = text.indexOf('\\begin{document}');
      if (body >= 0) text = text.slice(body); // count the document, not the preamble
      text = text
        .replace(/(^|[^\\])%.*$/gm, '$1') // comments
        .replace(/\\(?:label|ref|eqref|[cC]ref|autoref|pageref|cite\w*|include\w*|input|begin|end|bibliography\w*|usepackage|href|url)\*?(?:\[[^\]]*\])*\{[^}]*\}/g, ' ') // non-prose arguments
        .replace(/\\[a-zA-Z@]+\*?/g, ' ') // other commands (their {text} still counts)
        .replace(/\$[^$]*\$/g, ' '); // inline math
      const words = text.match(/[\p{L}\p{N}][\p{L}\p{N}'’-]*/gu) || [];
      wordInfo.textContent = `this file ${words.length.toLocaleString()}`;
    }, 300);
  }

  function setSync(s) {
    const labels = {
      connecting: 'Connecting…', saved: 'All changes saved', saving: 'Saving…',
      offline: 'Offline — edits will sync when reconnected', readonly: 'Read-only',
    };
    clear(syncStatus, h('span', { class: 'sync-dot', 'aria-hidden': 'true' }), labels[s]);
    syncStatus.className = `sync-status ${s}`;
  }

  async function jumpTo(file, line, col = 0, length = 0) {
    if (!state.files.some((f) => f.path === file)) return toast(`${file} is not part of this project`, 'error');
    if (state.current?.path !== file) {
      await openFile(file);
      if (state.current?.editor) state.current.editor.gotoLine(line || 1, col, length);
      else if (state.current) Object.assign(state.current, { pendingLine: line || 1, pendingCol: col, pendingLength: length });
    } else {
      state.current.editor?.gotoLine(line || 1, col, length);
    }
  }

  function dirOf(item) { return item ? item.path : ''; }

  async function newItem(type, dir) {
    const name = await promptDialog(type === 'dir' ? 'New folder' : 'New file', {
      label: dir ? `Inside ${dir}/` : 'Name', value: type === 'dir' ? 'figures' : 'chapter.tex', okLabel: 'Create',
      hint: type === 'dir' ? '' : 'Use .tex for LaTeX, .bib for references. Include it with \\input{name}.',
    });
    if (!name) return;
    const path = dir ? `${dir}/${name}` : name;
    try {
      await api.post(`/api/projects/${project.id}/files`, { path, type });
      await refreshFiles();
      if (type === 'file') openFile(path.replace(/\/+/g, '/'));
    } catch (err) { toast(err.message, 'error'); }
  }

  function pickUpload(dir) {
    const input = h('input', { type: 'file', multiple: true });
    input.addEventListener('change', () => uploadFiles([...input.files], dir));
    input.click();
  }

  async function uploadFiles(files, dir) {
    if (!files.length) return;
    for (const f of files) {
      const path = dir ? `${dir}/${f.name}` : f.name;
      const existing = state.files.find((x) => x.path === path);
      if (existing && !(await confirmDialog('Replace file?', `${path} already exists. Replace it with the uploaded file?`, { okLabel: 'Replace' }))) continue;
      try { await api.upload(`/api/projects/${project.id}/file?path=${encodeURIComponent(path)}`, f); } catch (err) { toast(`${f.name}: ${err.message}`, 'error'); }
    }
    toast(`Uploaded ${files.length} file${files.length > 1 ? 's' : ''}`, 'success');
    refreshFiles();
  }

  // Drag files from the desktop onto the file panel.
  filesPanel.addEventListener('dragover', (e) => { if (canEdit() && e.dataTransfer.types.includes('Files')) { e.preventDefault(); filesPanel.classList.add('drop'); } });
  filesPanel.addEventListener('dragleave', () => filesPanel.classList.remove('drop'));
  filesPanel.addEventListener('drop', (e) => {
    filesPanel.classList.remove('drop');
    if (!canEdit() || !e.dataTransfer.files.length) return;
    e.preventDefault();
    const row = e.target.closest('.tree-row');
    const target = row ? state.files.find((f) => f.path === row.title) : null;
    const dir = target ? (target.type === 'dir' ? target.path : target.path.split('/').slice(0, -1).join('/')) : '';
    uploadFiles([...e.dataTransfer.files], dir);
  });

  async function fileAction(action, item) {
    try {
      if (action === 'main') {
        await api.patch(`/api/projects/${project.id}`, { mainFile: item.path });
        project.mainFile = item.path;
        tree.update({ mainFile: item.path });
        toast(`${item.path} is now the main document`, 'success');
      } else if (action === 'newFile') newItem('file', dirOf(item));
      else if (action === 'newFolder') newItem('dir', dirOf(item));
      else if (action === 'upload') pickUpload(dirOf(item));
      else if (action === 'download') location.href = `/api/projects/${project.id}/file?path=${encodeURIComponent(item.path)}&raw=1&download=1`;
      else if (action === 'rename') {
        const to = await promptDialog('Rename or move', { label: 'New path', value: item.path, okLabel: 'Rename', hint: 'Use slashes to move into a folder, e.g. chapters/intro.tex' });
        if (to && to !== item.path) { await api.post(`/api/projects/${project.id}/move`, { from: item.path, to }); }
      } else if (action === 'delete') {
        const what = item.type === 'dir' ? `the folder ${item.path} and everything in it` : item.path;
        if (await confirmDialog('Delete?', `Delete ${what} for everyone? This cannot be undone.`, { okLabel: 'Delete', danger: true })) {
          await api.del(`/api/projects/${project.id}/file?path=${encodeURIComponent(item.path)}`);
        }
      }
    } catch (err) { toast(err.message, 'error'); }
  }

  // ------------------------------------------------------------------ compile

  const pdfUrl = (ts) => `/api/projects/${project.id}/output/pdf?t=${ts || Date.now()}`;

  async function compile({ clean = false } = {}) {
    if (state.compiling) { state.compileQueued = true; return; }
    state.compiling = true;
    compileBtn.disabled = true;
    compileBtn.classList.add('busy');
    compileBtn.lastChild.textContent = 'Compiling…';
    compileNote.textContent = '';
    try {
      const result = await api.post(`/api/projects/${project.id}/compile`, { clean });
      state.lastResult = result;
      const errs = result.errors.filter((e) => e.level === 'error').length;
      const { warnings } = issueCounts(result);
      clear(issuesTabBtn, 'Issues', errs ? h('span', { class: 'badge red' }, errs) : warnings ? h('span', { class: 'badge' }, warnings) : null);
      renderIssues(issuesHost, result, { onJump: jumpTo, onShowRaw: showRawLog });
      // The viewer keeps its scroll position; jumping to the cursor happens only on request (Find in PDF).
      if (result.pdf) await viewer.load(pdfUrl(result.ts));
      if (!result.pdf) showPreviewTab('issues');
      else refreshSlides();
      compileNote.textContent = result.status === 'success' ? '' : result.status === 'error' ? `${errs} error${errs === 1 ? '' : 's'}` : 'Failed';
      loadSymbols();
    } catch (err) {
      toast(err.message, 'error');
    } finally {
      state.compiling = false;
      compileBtn.disabled = false;
      compileBtn.classList.remove('busy');
      compileBtn.lastChild.textContent = 'Recompile';
      if (state.compileQueued) { state.compileQueued = false; compile(); }
    }
  }

  function compileMenu() {
    const texFiles = state.files.filter((f) => f.type === 'file' && f.path.endsWith('.tex'));
    menu(compileMore, [
      { label: `${state.autoCompile ? '✓ ' : ''}Auto-compile while typing`, onClick: () => {
        state.autoCompile = !state.autoCompile;
        localStorage.setItem('rootex.autocompile', state.autoCompile ? '1' : '0');
        toast(`Auto-compile ${state.autoCompile ? 'on' : 'off'}`);
      } },
      { label: 'Clear cache and recompile', icon: 'refresh', onClick: () => compile({ clean: true }) },
      '-',
      ...Object.entries(ENGINE_LABELS).map(([k, label]) => ({
        label: `${project.engine === k ? '✓ ' : ''}Engine: ${label}`,
        disabled: !canEdit(),
        onClick: async () => { await api.patch(`/api/projects/${project.id}`, { engine: k }); project.engine = k; toast(`Engine set to ${label}`); },
      })),
      '-',
      ...texFiles.slice(0, 12).map((f) => ({
        label: `${project.mainFile === f.path ? '✓ ' : ''}Main: ${f.path}`,
        disabled: !canEdit(),
        onClick: () => fileAction('main', f),
      })),
    ]);
  }

  async function showRawLog() {
    const text = await api.get(`/api/projects/${project.id}/output/log`).catch((e) => e.message);
    modal('Raw compile log', () => h('pre', { class: 'raw-log' }, text), { wide: true });
  }

  function showPreviewTab(tab) {
    pdfTabBtn.classList.toggle('active', tab === 'pdf');
    issuesTabBtn.classList.toggle('active', tab === 'issues');
    slidesTabBtn.classList.toggle('active', tab === 'slides');
    pdfHost.hidden = tab !== 'pdf';
    issuesHost.hidden = tab !== 'issues';
    slidesHost.hidden = tab !== 'slides';
    viewer.controls.hidden = tab !== 'pdf';
    state.previewTab = tab;
    if (tab === 'slides') slides.show(); else slides.hide();
  }

  // ------------------------------------------------------------------ slides studio (Beamer)
  const mainView = () => (state.current?.path === project.mainFile ? state.current.editor?.view || null : null);
  const slides = new SlidesPanel(slidesHost, {
    projectId: project.id,
    mainFile: () => project.mainFile,
    canEdit: () => canEdit(),
    text: () => mainView()?.state.doc.toString() ?? null,
    view: mainView,
    openMain: async () => {
      if (!mainView()) await openFile(project.mainFile);
      for (let i = 0; i < 40 && !mainView(); i++) await new Promise((r) => setTimeout(r, 100));
      return mainView();
    },
    jumpToLine: (line) => jumpTo(project.mainFile, line, 0, 0),
    selectRange: async (from, to) => {
      const view = await slides.ctx.openMain();
      if (!view) return;
      view.dispatch({ selection: { anchor: from, head: to }, scrollIntoView: true });
      view.focus();
    },
    images: () => state.files.filter((f) => f.type === 'file' && /\.(png|jpe?g|pdf|eps)$/i.test(f.path)).map((f) => f.path),
    compile: () => compile(),
    pdfUrl: () => pdfUrl(state.lastResult?.ts),
  });
  /** Show the Slides tab when the main document is a Beamer presentation. */
  async function refreshSlides({ open = false } = {}) {
    const beamer = await slides.onCompiled().catch(() => false);
    const was = !slidesTabBtn.hidden;
    slidesTabBtn.hidden = !beamer;
    if (!beamer && state.previewTab === 'slides') showPreviewTab('pdf');
    if (beamer && (open || !was)) showPreviewTab('slides');
  }

  function togglePreview() {
    main.classList.toggle('no-preview');
    localStorage.setItem('rootex.nopreview', main.classList.contains('no-preview') ? '1' : '0');
  }
  if (localStorage.getItem('rootex.nopreview') === '1') main.classList.add('no-preview');

  let autoTimer = null;
  let symbolsTimer = null;
  let fontTimer = null;
  function onLocalEdit() {
    // Keep the toolbar's font and size in step with hand edits to the preamble.
    if (state.current?.path === project.mainFile) { clearTimeout(fontTimer); fontTimer = setTimeout(() => toolbar.refreshFonts(), 2500); }
    if (state.autoCompile) {
      clearTimeout(autoTimer);
      autoTimer = setTimeout(() => compile(), 2500);
    }
    clearTimeout(symbolsTimer);
    symbolsTimer = setTimeout(loadSymbols, 4000);
    scheduleOutline();
    scheduleWordCount();
  }

  // ------------------------------------------------------------------ outline

  let outlineTimer = null;
  function scheduleOutline(ms = 1500) {
    clearTimeout(outlineTimer);
    outlineTimer = setTimeout(loadOutline, ms);
  }
  async function loadOutline() {
    try { state.outline = (await api.get(`/api/projects/${project.id}/outline`)).outline; } catch { return; }
    drawOutline();
  }
  let outlineMark = null;
  function drawOutline() {
    if (!state.outline.length) {
      clear(outlineList, h('p', { class: 'muted small pad' }, 'Headings like \\section{…} in your main document (and files it \\inputs) appear here.'));
      return;
    }
    clear(outlineList, state.outline.map((o) => h('button', {
      class: `outline-item depth-${Math.max(0, Math.min(4, o.depth))}`, dataset: { file: o.file, line: String(o.line) },
      title: `${o.file}, line ${o.line}`, onclick: () => jumpTo(o.file, o.line),
    }, o.number && h('span', { class: 'sec-num' }, o.number), h('span', { class: 'outline-title' }, o.title))));
    state.hereKey = '';
    if (state.current?.editor) updateHere(state.current.editor.view);
    if (outlineMark) markOutline(outlineMark);
  }
  function markOutline(target) {
    outlineMark = target;
    outlineList.querySelectorAll('.outline-item.here').forEach((el) => el.classList.remove('here'));
    if (!target) return;
    const el = outlineList.querySelector(`.outline-item[data-file="${CSS.escape(target.file)}"][data-line="${target.line}"]`);
    if (el) { el.classList.add('here'); el.scrollIntoView({ block: 'nearest' }); }
  }

  // ------------------------------------------------------------------ SyncTeX, tidy, split, history

  async function syncToPdf(silent) {
    const c = state.current;
    if (!c?.editor || !/\.tex$/i.test(c.path)) { if (!silent) toast('Open a .tex file first'); return; }
    const view = c.editor.view;
    const line = view.state.doc.lineAt(view.state.selection.main.head).number;
    try {
      const { boxes } = await api.get(`/api/projects/${project.id}/sync/pdf?file=${encodeURIComponent(c.path)}&line=${line}`);
      if (!boxes.length) { if (!silent) toast('This line has no visible output in the PDF'); return; }
      if (main.classList.contains('no-preview')) togglePreview();
      showPreviewTab('pdf');
      viewer.highlight(boxes);
    } catch (err) { if (!silent) toast(err.status === 409 ? 'Compile first, then try again' : err.message, 'error'); }
  }
  viewer.onDoubleClick = async ({ page, x, y }) => {
    try {
      const { hit } = await api.get(`/api/projects/${project.id}/sync/code?page=${page}&x=${x.toFixed(2)}&y=${y.toFixed(2)}`);
      if (hit) jumpTo(hit.file, hit.line);
      else toast('No source found for that spot');
    } catch (err) { toast(err.status === 409 ? 'Compile first, then try again' : err.message, 'error'); }
  };

  function runTidy() {
    const ed = state.current?.editor;
    if (!ed?.isLatex || !canEdit()) return;
    const n = ed.tidy();
    toast(n ? 'Tidied up: indentation, spacing and table columns' : 'Already tidy', n ? 'success' : 'info');
  }

  function openSplit() {
    const c = state.current;
    if (!c?.editor?.isLatex || !canEdit()) return;
    splitDialog({
      view: c.editor.view, projectId: project.id, currentPath: c.path,
      existingFiles: state.files.filter((f) => f.type === 'file').map((f) => f.path),
      onDone: () => { refreshFiles(); scheduleOutline(800); },
    });
  }

  function openHistory() {
    historyDialog(project, { canEdit: canEdit(), onRestored: () => { refreshFiles(); scheduleOutline(500); } });
  }

  async function loadSymbols() {
    try { state.symbols = await api.get(`/api/projects/${project.id}/symbols`); } catch { /* ignore */ }
  }

  // ------------------------------------------------------------------ boot

  const onKey = (e) => {
    if ((e.ctrlKey || e.metaKey) && e.shiftKey && e.key.toLowerCase() === 'f') { e.preventDefault(); setSideTab('search'); return; }
    // The editor handles these itself when focused (and marks the event as handled).
    if (e.defaultPrevented) return;
    if ((e.ctrlKey || e.metaKey) && (e.key === 's' || e.key === 'Enter')) { e.preventDefault(); compile(); }
  };
  window.addEventListener('keydown', onKey);

  applyRole();
  renderIssues(issuesHost, null, {});
  applyLang();
  toolbar.refreshFonts();
  grammar.init(project.id).then(drawLangChip);
  refreshWordCount();
  const wcEvery = setInterval(() => { if (!document.hidden) refreshWordCount(); }, 45_000); // picks up co-authors' edits
  connectEvents();
  await refreshFiles();
  const last = localStorage.getItem(`rootex.lastfile.${project.id}`);
  const first = [last, project.mainFile].find((p) => p && state.files.some((f) => f.path === p))
    || state.files.find((f) => f.type === 'file' && f.text)?.path;
  // A link from a comment notification: open that discussion.
  const linkedComment = new URLSearchParams(location.search).get('comment');
  if (linkedComment) {
    history.replaceState(null, '', location.pathname);
    review.load().then(() => {
      const t = review.threads.find((x) => x.id === linkedComment);
      if (!t) return toast('That comment is no longer there.', 'info');
      review.openThread(t.id);
      review.jumpToThread(t);
    });
  }
  if (first) openFile(first); else showPlaceholder('Create or upload a file to get started.');
  loadSymbols();
  loadOutline();
  api.get(`/api/projects/${project.id}/chat`).then(({ messages }) => chat.setMessages(messages)).catch(() => {});
  // Show the last PDF straight away if there is one; otherwise compile once.
  viewer.load(pdfUrl()).then((ok) => { if (!ok) compile(); else refreshSlides({ open: true }); });

  return () => {
    state.destroyed = true;
    clearInterval(wcEvery);
    clearTimeout(wcTimer);
    grammar.projectId = null;
    window.removeEventListener('keydown', onKey);
    clearTimeout(autoTimer);
    clearTimeout(symbolsTimer);
    closeCurrent();
    viewer.destroy();
    eventsWs?.close();
  };
}

function setupSplitters(main, s1, s2) {
  const saved = JSON.parse(localStorage.getItem('rootex.layout') || '{}');
  let side = saved.side || 240;
  let preview = saved.preview || 0.45; // fraction of remaining width
  const apply = () => {
    main.style.setProperty('--side-w', `${side}px`);
    main.style.setProperty('--preview-frac', String(preview));
  };
  apply();
  const drag = (splitter, onMove) => {
    splitter.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      splitter.setPointerCapture(e.pointerId);
      document.body.classList.add('resizing');
      const move = (ev) => { onMove(ev); apply(); };
      const up = () => {
        splitter.removeEventListener('pointermove', move);
        splitter.removeEventListener('pointerup', up);
        document.body.classList.remove('resizing');
        localStorage.setItem('rootex.layout', JSON.stringify({ side, preview }));
      };
      splitter.addEventListener('pointermove', move);
      splitter.addEventListener('pointerup', up);
    });
  };
  drag(s1, (ev) => { side = Math.max(160, Math.min(480, ev.clientX - main.getBoundingClientRect().left)); });
  drag(s2, (ev) => {
    const r = main.getBoundingClientRect();
    const rest = r.width - side - 12;
    preview = Math.max(0.2, Math.min(0.75, (r.right - ev.clientX) / rest));
  });
}
