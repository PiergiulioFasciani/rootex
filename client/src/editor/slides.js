// The slides studio: Beamer presentations handled like a slide deck. A sorter with
// thumbnails (from the last compile), the current slide previewed on its own in about a
// second, new slides from layouts, a theme picker, an animations panel and presenter mode.
// Every action is an ordinary edit of the LaTeX source, so hand-written frames keep working.
import * as pdfjs from 'pdfjs-dist/build/pdf.mjs';
import { h, clear, icon, toast, menu, modal, popover, confirmDialog, promptDialog } from '../dom.js';
import { api } from '../api.js';
import {
  parseDeck, frameAt, frameKey, moveFrame, duplicateFrame, deleteFrame, setFrameTitle, setDesign, insertFrame,
  LAYOUTS, THEMES, COLOR_THEMES, FONT_THEMES, ASPECTS, describeAnimation, specClick,
} from '../../../shared/beamer.js';
import { startPresentation, renderPage } from './present.js';

pdfjs.GlobalWorkerOptions.workerSrc = '/pdf.worker.min.mjs';

const ASPECT_RATIO = { 169: 16 / 9, 1610: 16 / 10, 43: 4 / 3, 32: 3 / 2, 54: 5 / 4, 149: 14 / 9, 141: 1.41 };

export class SlidesPanel {
  /**
   * ctx: {
   *   projectId, mainFile(), canEdit(), text() (live text of the main file, or null if not open),
   *   view() (editor view if the main file is open), openMain() (opens it, resolves to the view),
   *   jumpToLine(line), compile(), pdfUrl(), lastCompileTs()
   * }
   */
  constructor(host, ctx) {
    Object.assign(this, { host, ctx });
    this.deck = null;
    this.text = '';
    this.map = null; // from the server: frames of the last compile, with pages
    this.pdf = null; // pdf.js document of the last compile
    this.thumbs = new Map(); // page -> canvas
    this.current = 0;
    this.previewDoc = null;
    this.previewStep = null;
    this.previewIndex = -1;
    this.previewTimer = null;
    this.dirty = false; // edited since the last compile
    this.build();
  }

  // ------------------------------------------------------------ layout
  build() {
    this.newBtn = h('button', { class: 'btn small primary', type: 'button', onclick: () => this.newSlideMenu() }, icon('plus', 14), 'New slide', icon('chevron-down', 11));
    this.themeBtn = h('button', { class: 'tool-text-btn', type: 'button', onclick: () => this.themePicker() }, icon('palette', 14), h('span', { class: 'lbl' }, 'Theme'));
    this.animBtn = h('button', { class: 'tool-text-btn', type: 'button', onclick: () => this.animationsPanel() }, icon('sparkle', 14), h('span', { class: 'lbl' }, 'Animations'));
    this.presentBtn = h('button', { class: 'btn small', type: 'button', onclick: () => this.presentMenu() }, icon('play', 14), 'Present', icon('chevron-down', 11));
    this.stage = h('div', { class: 'sl-stage' });
    this.stepBar = h('div', { class: 'sl-steps' });
    this.stageNote = h('div', { class: 'sl-stage-note muted small' });
    this.sorter = h('div', { class: 'sl-sorter', role: 'listbox', 'aria-label': 'Slides' });
    clear(this.host, h('div', { class: 'sl' },
      h('div', { class: 'sl-bar' }, this.newBtn, this.themeBtn, this.animBtn, h('span', { class: 'grow' }), this.presentBtn),
      h('div', { class: 'sl-top' }, this.stage, h('div', { class: 'sl-stage-foot' }, this.stepBar, this.stageNote)),
      this.sorter));
    this.sorter.addEventListener('keydown', (e) => this.sorterKeys(e));
  }

  // ------------------------------------------------------------ data
  /** Re-read the main file (live) and redraw the sorter. */
  refreshText() {
    const t = this.ctx.text();
    if (t === null) return false;
    if (t === this.text && this.deck) return true;
    this.text = t;
    this.deck = parseDeck(t);
    this.drawSorter();
    return true;
  }

  async loadMain() {
    if (this.ctx.text() !== null) return this.refreshText();
    try {
      const r = await fetch(`/api/projects/${this.ctx.projectId}/file?path=${encodeURIComponent(this.ctx.mainFile())}&raw=1&t=${Date.now()}`);
      this.text = await r.text();
      this.deck = parseDeck(this.text);
      this.drawSorter();
    } catch { /* offline */ }
    return !!this.deck;
  }

  /** After each compile: fetch the frame→page map and the PDF for thumbnails. */
  async onCompiled() {
    this.dirty = false;
    try { this.map = await api.get(`/api/projects/${this.ctx.projectId}/slides/map`); } catch { this.map = null; }
    const task = pdfjs.getDocument({ url: this.ctx.pdfUrl(), isEvalSupported: false });
    try {
      const doc = await task.promise;
      this.pdfTask?.destroy();
      this.pdfTask = task;
      this.pdf = doc;
      this.thumbs.clear();
    } catch { task.destroy(); }
    await this.loadMain();
    this.drawSorter();
    return this.map?.beamer;
  }

  /** The editor changed (main file open). */
  onEdit(view, docChanged) {
    if (docChanged) this.dirty = true;
    if (!this.visible) { if (docChanged) this.text = null; return; }
    if (docChanged) {
      this.text = view.state.doc.toString();
      this.deck = parseDeck(this.text);
      clearTimeout(this.drawTimer);
      this.drawTimer = setTimeout(() => this.drawSorter(), 400);
    }
    const f = frameAt(this.deck, view.state.selection.main.head);
    const idx = f ? f.index : 0;
    if (idx !== this.current) { this.current = idx; this.markCurrent(); this.schedulePreview(150); } else if (docChanged) {
      const now = this.deck.frames[idx];
      if (!now || frameKey(this.text, now) !== this.previewKey) this.schedulePreview(900);
    }
  }

  show() {
    this.visible = true;
    this.loadMain().then(() => { this.markCurrent(); if (!this.previewDoc) this.schedulePreview(0); });
  }

  hide() { this.visible = false; }

  // ------------------------------------------------------------ the sorter
  thumbFor(frame) {
    if (!this.map?.frames || !this.pdf) return null;
    const key = frameKey(this.text, frame);
    let m = this.map.frames.find((x) => x.key === key && x.pages);
    let stale = false;
    if (!m) { // edited since the last compile: same title, else same position
      m = this.map.frames.find((x) => x.pages && x.title === frame.titleText && frame.titleText) || this.map.frames[frame.index];
      stale = true;
    }
    return m?.pages ? { page: m.pages[1], steps: m.pages[1] - m.pages[0] + 1, stale } : null;
  }

  drawSorter() {
    if (!this.deck) return;
    const ratio = ASPECT_RATIO[this.deck.design.aspect] || 4 / 3;
    this.host.style.setProperty('--slide-ratio', String(ratio));
    const canEdit = this.ctx.canEdit();
    this.newBtn.hidden = !canEdit;
    this.themeBtn.hidden = !canEdit;
    const cards = [];
    let n = 0;
    for (const it of this.deck.items) {
      if (it.type !== 'frame') {
        cards.push(h('div', { class: `sl-section ${it.type}`, dataset: { section: it.from } }, icon(it.type === 'section' ? 'bookmark' : 'dot', 12), it.title || 'Section'));
        continue;
      }
      const f = it;
      n++;
      const t = this.thumbFor(f);
      const canvasBox = h('div', { class: 'sl-thumb' });
      if (t) {
        const cached = this.thumbs.get(t.page);
        if (cached) canvasBox.append(cached);
        else {
          canvasBox.classList.add('loading');
          renderPage(this.pdf, t.page, 180).then((c) => { this.thumbs.set(t.page, c); canvasBox.classList.remove('loading'); canvasBox.append(c); }).catch(() => {});
        }
        if (t.stale) canvasBox.append(h('span', { class: 'sl-badge', title: 'Edited since the last compile' }, 'edited'));
        if (t.steps > 1) canvasBox.append(h('span', { class: 'sl-badge right', title: `${t.steps} steps (clicks)` }, icon('sparkle', 10), t.steps));
      } else {
        canvasBox.append(h('span', { class: 'sl-thumb-empty' }, f.isTitle ? 'Title slide' : f.summary || 'New slide'));
      }
      const card = h('div', {
        class: `sl-card ${f.index === this.current ? 'current' : ''}`, role: 'option', tabindex: f.index === this.current ? 0 : -1,
        'aria-selected': f.index === this.current ? 'true' : 'false', draggable: canEdit ? 'true' : 'false', dataset: { index: f.index },
        title: `Slide ${n}${f.titleText ? `: ${f.titleText}` : ''} (line ${f.line})`,
        onclick: () => this.select(f.index, true),
        ondblclick: () => canEdit && this.renameSlide(f),
        oncontextmenu: (e) => { e.preventDefault(); this.slideMenu(f, card); },
      },
      canvasBox,
      h('div', { class: 'sl-cap' }, h('span', { class: 'sl-num' }, n), h('span', { class: 'sl-title' }, f.titleText || (f.isTitle ? 'Title' : h('i', { class: 'muted' }, f.summary || 'Untitled'))),
        f.notes.length ? icon('note', 11) : null,
        canEdit && h('button', { class: 'icon-btn tiny sl-more', type: 'button', 'aria-label': 'Slide actions', onclick: (e) => { e.stopPropagation(); this.slideMenu(f, e.currentTarget); } }, icon('more', 13))));
      if (canEdit) this.dragHandlers(card, f);
      cards.push(card);
    }
    if (canEdit) cards.push(h('button', { class: 'sl-add', type: 'button', onclick: () => this.newSlideMenu(this.deck.frames.length - 1) }, icon('plus', 18), 'New slide'));
    if (!this.deck.frames.length) cards.unshift(h('p', { class: 'muted small sl-empty' }, 'No slides yet.'));
    clear(this.sorter, ...cards);
    this.stageNote.textContent = this.map?.beamer === false ? '' : !this.pdf ? 'Compile to see thumbnails of all slides.' : '';
  }

  markCurrent() {
    for (const c of this.sorter.querySelectorAll('.sl-card')) {
      const on = Number(c.dataset.index) === this.current;
      c.classList.toggle('current', on);
      c.setAttribute('aria-selected', on ? 'true' : 'false');
      c.tabIndex = on ? 0 : -1;
      if (on && this.visible) c.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    }
  }

  async select(index, jump) {
    this.current = index;
    this.markCurrent();
    this.schedulePreview(0);
    const f = this.deck?.frames[index];
    if (jump && f) this.ctx.jumpToLine(f.line);
  }

  sorterKeys(e) {
    if (!this.deck) return;
    const last = this.deck.frames.length - 1;
    const go = (i) => { e.preventDefault(); this.select(Math.max(0, Math.min(last, i)), true); setTimeout(() => this.sorter.querySelector('.sl-card.current')?.focus(), 0); };
    if (e.key === 'ArrowRight' || e.key === 'ArrowDown') go(this.current + 1);
    else if (e.key === 'ArrowLeft' || e.key === 'ArrowUp') go(this.current - 1);
    else if (e.key === 'Home') go(0);
    else if (e.key === 'End') go(last);
    else if ((e.key === 'Delete' || e.key === 'Backspace') && this.ctx.canEdit()) { e.preventDefault(); this.remove(this.deck.frames[this.current]); }
    else if (e.key === 'd' && (e.ctrlKey || e.metaKey) && this.ctx.canEdit()) { e.preventDefault(); this.duplicate(this.deck.frames[this.current]); }
  }

  dragHandlers(card, f) {
    card.addEventListener('dragstart', (e) => { this.dragging = f.index; e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('text/plain', `slide ${f.index}`); card.classList.add('dragging'); });
    card.addEventListener('dragend', () => { this.dragging = null; card.classList.remove('dragging'); this.sorter.querySelectorAll('.drop-before, .drop-after').forEach((x) => x.classList.remove('drop-before', 'drop-after')); });
    card.addEventListener('dragover', (e) => {
      if (this.dragging === null || this.dragging === undefined) return;
      e.preventDefault();
      const r = card.getBoundingClientRect();
      const after = e.clientX > r.left + r.width / 2;
      this.sorter.querySelectorAll('.drop-before, .drop-after').forEach((x) => x.classList.remove('drop-before', 'drop-after'));
      card.classList.add(after ? 'drop-after' : 'drop-before');
    });
    card.addEventListener('drop', (e) => {
      e.preventDefault();
      const after = card.classList.contains('drop-after');
      const from = this.dragging;
      this.dragging = null;
      const target = after ? (f.index + 1 < this.deck.frames.length ? { before: f.index + 1 } : { end: true }) : { before: f.index };
      if (from !== f.index) this.move(from, target);
    });
  }

  // ------------------------------------------------------------ editing actions
  /** Apply text changes to the main file (opening it first if needed). */
  async edit(changesFor, { select } = {}) {
    if (!this.ctx.canEdit()) return false;
    const view = await this.ctx.openMain();
    if (!view) return false;
    const text = view.state.doc.toString();
    const deck = parseDeck(text);
    const result = changesFor(text, deck);
    if (!result) return false;
    const changes = Array.isArray(result) ? result : result.changes;
    if (!changes?.length) return false;
    view.dispatch({ changes, userEvent: 'input.slides', scrollIntoView: true, ...(result.cursor !== undefined ? { selection: { anchor: result.cursor } } : {}) });
    this.dirty = true;
    this.refreshText();
    if (select !== undefined) this.select(typeof select === 'function' ? select(this.deck) : select, true);
    this.autoCompile();
    return true;
  }

  autoCompile() {
    clearTimeout(this.compileTimer);
    this.compileTimer = setTimeout(() => this.ctx.compile(), 700);
  }

  move(from, target) {
    const key = frameKey(this.text, this.deck.frames[from]);
    this.edit((text, deck) => moveFrame(text, deck, from, target), { select: (deck) => Math.max(0, deck.frames.findIndex((f) => frameKey(this.text, f) === key)) });
  }

  duplicate(f) { this.edit((text, deck) => duplicateFrame(text, deck, f.index), { select: f.index + 1 }); }

  async remove(f) {
    const name = f.titleText ? `“${f.titleText}”` : 'this slide';
    if (!(await confirmDialog(`Delete ${name}?`, 'The frame is removed from the source. You can undo with Ctrl+Z.', { okLabel: 'Delete', danger: true }))) return;
    this.edit((text, deck) => deleteFrame(text, deck, f.index), { select: Math.max(0, f.index - 1) });
  }

  async renameSlide(f) {
    const title = await promptDialog('Slide title', { value: f.title, okLabel: 'Save', hint: 'LaTeX is fine here, e.g. \\emph{…}.' });
    if (title === undefined || title === null || title === f.title) return;
    this.edit((text, deck) => setFrameTitle(text, deck.frames[f.index], title), { select: f.index });
  }

  slideMenu(f, anchor) {
    const last = this.deck.frames.length - 1;
    menu(anchor, [
      { label: 'Go to the code', icon: 'code', onClick: () => this.select(f.index, true) },
      { label: 'Rename…', icon: 'edit', onClick: () => this.renameSlide(f) },
      { label: 'Duplicate', icon: 'copy', hint: 'Ctrl+D', onClick: () => this.duplicate(f) },
      { label: 'New slide after this…', icon: 'plus', onClick: () => this.newSlideMenu(f.index, anchor) },
      '-',
      { label: 'Move up', icon: 'arrow-up', disabled: f.index === 0, onClick: () => this.move(f.index, { before: f.index - 1 }) },
      { label: 'Move down', icon: 'arrow-down', disabled: f.index === last, onClick: () => this.move(f.index, f.index + 2 <= last ? { before: f.index + 2 } : { end: true }) },
      '-',
      { label: 'Delete', icon: 'trash', danger: true, onClick: () => this.remove(f) },
    ]);
  }

  async newSlideMenu(afterIndex = this.current, anchor = this.newBtn) {
    if (!this.ctx.canEdit()) return;
    const images = this.ctx.images();
    menu(anchor, [
      { header: 'New slide from a layout' },
      ...LAYOUTS.map((l) => ({
        label: l.label, icon: `layout-${l.id}`,
        onClick: async () => {
          let image = null;
          if ((l.id === 'image' || l.id === 'image-text') && images.length) image = await this.pickImage(images);
          if (image === undefined) return;
          this.edit((text, deck) => insertFrame(text, deck, deck.frames.length ? afterIndex : null, l.build({ image: image ? image.replace(/\.(pdf|png|jpe?g)$/i, '') : null })),
            { select: deck0(afterIndex) });
        },
      })),
    ], { className: 'sl-layout-menu' });
    function deck0(i) { return (deck) => Math.min(deck.frames.length - 1, (deck.frames.length && i !== null ? i + 1 : 0)); }
  }

  pickImage(images) {
    return modal('Choose an image', (close) => h('div', { class: 'sl-pick' },
      h('p', { class: 'muted small' }, 'From this project. You can change it later with “Edit image”.'),
      h('div', { class: 'sl-pick-grid' }, images.map((p) => h('button', { class: 'sl-pick-item', type: 'button', onclick: () => close(p) },
        /\.(png|jpe?g|gif|svg|webp)$/i.test(p) ? h('img', { src: `/api/projects/${this.ctx.projectId}/file?path=${encodeURIComponent(p)}&raw=1`, alt: '' }) : icon('file', 28),
        h('span', {}, p.split('/').pop())))),
      h('div', { class: 'row end' }, h('button', { class: 'btn', type: 'button', onclick: () => close(null) }, 'Use a placeholder'))));
  }

  // ------------------------------------------------------------ the current slide on its own
  schedulePreview(ms) {
    clearTimeout(this.previewTimer);
    if (!this.visible) return;
    this.previewTimer = setTimeout(() => this.preview(), ms);
  }

  async preview({ design } = {}) {
    if (!this.deck?.frames.length) { clear(this.stage, h('div', { class: 'sl-stage-empty muted' }, 'Add a slide to get started.')); clear(this.stepBar); return null; }
    const index = Math.min(this.current, this.deck.frames.length - 1);
    const frame = this.deck.frames[index];
    const key = frameKey(this.text, frame);
    const id = (this.previewId = (this.previewId || 0) + 1);
    if (!design) { this.stage.classList.add('busy'); this.stageNote.textContent = 'Updating…'; }
    // the server compiles the saved text: give the last keystrokes a moment to arrive
    await new Promise((r) => setTimeout(r, 120));
    let res;
    try {
      res = await fetch(`/api/projects/${this.ctx.projectId}/slides/preview`, {
        method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Rootex': '1' }, body: JSON.stringify({ index, design }),
      });
    } catch { if (!design) this.stageNote.textContent = 'Offline'; return null; }
    if (!design && id !== this.previewId) return null;
    if (!res.ok) {
      const body = await res.json().catch(() => ({}));
      if (design) return { errors: body.errors || [{ message: body.error || 'Could not show this slide.' }] };
      this.stage.classList.remove('busy');
      this.stageNote.textContent = '';
      clear(this.stage, h('div', { class: 'sl-stage-error' }, icon('alert', 18), h('div', {},
        h('strong', {}, 'This slide has an error'),
        (body.errors || [{ message: body.error || 'It could not be compiled.' }]).slice(0, 3).map((e) => h('p', { class: 'small' }, e.message)))));
      clear(this.stepBar);
      return null;
    }
    const buf = await res.arrayBuffer();
    const errors = JSON.parse(decodeURIComponent(res.headers.get('X-Rootex-Errors') || '%5B%5D'));
    const task = pdfjs.getDocument({ data: buf, isEvalSupported: false });
    const doc = await task.promise;
    if (design) return { doc, task, errors };
    if (id !== this.previewId) { task.destroy(); return null; }
    this.previewTask?.destroy();
    this.previewTask = task;
    this.previewDoc = doc;
    this.previewKey = key;
    if (this.previewIndex !== index) this.previewStep = null;
    this.previewIndex = index;
    this.stage.classList.remove('busy');
    this.stageNote.textContent = errors.length ? `${errors.length} error${errors.length === 1 ? '' : 's'} in this slide` : '';
    this.stageNote.classList.toggle('err', !!errors.length);
    this.drawStage();
    return null;
  }

  async drawStage() {
    const doc = this.previewDoc;
    if (!doc) return;
    const steps = doc.numPages;
    const step = Math.min(this.previewStep ?? steps, steps);
    const canvas = h('canvas', { class: 'sl-canvas' });
    const width = Math.max(240, this.stage.clientWidth - 16);
    await renderPage(doc, step, width, canvas, { maxHeight: Math.max(140, this.stage.clientHeight - 16) });
    clear(this.stage, canvas);
    clear(this.stepBar, steps > 1 && [
      h('button', { class: 'icon-btn tiny', type: 'button', 'aria-label': 'Previous step', disabled: step <= 1, onclick: () => { this.previewStep = step - 1; this.drawStage(); } }, icon('chevron-left', 13)),
      h('span', { class: 'small' }, step === 1 ? 'Before any click' : `After click ${step - 1}`, h('span', { class: 'muted' }, ` · ${steps} steps`)),
      h('button', { class: 'icon-btn tiny', type: 'button', 'aria-label': 'Next step', disabled: step >= steps, onclick: () => { this.previewStep = step + 1; this.drawStage(); } }, icon('chevron-right', 13)),
    ]);
  }

  // ------------------------------------------------------------ theme picker
  async themePicker() {
    await this.loadMain();
    if (!this.deck) return;
    const d = this.deck.design;
    const choice = { theme: d.theme?.name || 'default', color: d.color?.name || 'default', font: d.font?.name || 'default', aspect: d.aspect || '43' };
    const initial = { ...choice };
    let list = { themes: THEMES.map((name) => ({ name, available: true })), colors: COLOR_THEMES.map((name) => ({ name, available: true })) };
    api.get('/api/beamer/themes').then((l) => { list = l; drawGallery(); drawColors(); }).catch(() => {});
    const samples = new Map(); // `${theme}--${color}` -> canvas promise
    const sample = (theme, color) => {
      const k = `${theme}--${color}`;
      if (!samples.has(k)) {
        samples.set(k, pdfjs.getDocument({ url: `/api/beamer/sample?theme=${theme}&color=${color}`, isEvalSupported: false }).promise
          .then((doc) => renderPage(doc, 1, 200)).catch(() => null));
      }
      return samples.get(k);
    };
    const gallery = h('div', { class: 'tp-gallery' });
    const colors = h('div', { class: 'tp-colors' });
    const big = h('div', { class: 'tp-preview' });
    const bigNote = h('p', { class: 'muted small tp-preview-note' });
    const observer = new IntersectionObserver((entries) => {
      for (const e of entries) {
        if (!e.isIntersecting) continue;
        observer.unobserve(e.target);
        const { theme, color } = e.target.dataset;
        sample(theme, color).then((c) => { if (c) { e.target.querySelector('.tp-img').replaceChildren(c.cloneNode ? cloneCanvas(c) : c); } else e.target.querySelector('.tp-img').textContent = 'Not available'; });
      }
    }, { rootMargin: '200px' });
    const cloneCanvas = (c) => { const n = document.createElement('canvas'); n.width = c.width; n.height = c.height; n.style.aspectRatio = c.style.aspectRatio; n.getContext('2d').drawImage(c, 0, 0); return n; };
    const drawGallery = () => {
      observer.disconnect();
      clear(gallery, list.themes.map((t) => {
        const card = h('button', {
          class: `tp-card ${choice.theme === t.name ? 'on' : ''}`, type: 'button', disabled: !t.available, dataset: { theme: t.name, color: choice.color },
          title: t.available ? t.name : `${t.name} is not installed on this server`,
          onclick: () => { choice.theme = t.name; drawGallery(); drawColors(); tryIt(); },
        }, h('div', { class: 'tp-img loading' }), h('span', {}, t.name === 'default' ? 'Plain' : t.name));
        if (t.available) observer.observe(card);
        return card;
      }));
    };
    const drawColors = () => {
      clear(colors, list.colors.map((c) => {
        const b = h('button', {
          class: `tp-color ${choice.color === c.name ? 'on' : ''}`, type: 'button', disabled: !c.available, dataset: { theme: choice.theme, color: c.name },
          onclick: () => { choice.color = c.name; drawGallery(); drawColors(); tryIt(); },
        }, h('div', { class: 'tp-img loading' }), h('span', {}, c.name === 'default' ? 'Theme colours' : c.name));
        if (c.available) observer.observe(b);
        return b;
      }));
    };
    let tryId = 0;
    const tryIt = async () => {
      const id = ++tryId;
      big.classList.add('busy');
      bigNote.textContent = 'Showing your current slide with these settings…';
      const r = await this.preview({ design: { theme: choice.theme, color: choice.color, font: choice.font, aspect: choice.aspect } });
      if (id !== tryId) { r?.task?.destroy(); return; }
      big.classList.remove('busy');
      if (!r?.doc) { bigNote.textContent = r?.errors?.[0]?.message || 'Could not show your slide with this theme.'; return; }
      const c = await renderPage(r.doc, r.doc.numPages, Math.max(300, big.clientWidth - 2));
      r.task.destroy();
      clear(big, c);
      bigNote.textContent = 'Your current slide with these settings.';
    };
    const fontSel = h('select', { onchange: () => { choice.font = fontSel.value; tryIt(); } }, FONT_THEMES.map(([v, l]) => h('option', { value: v, selected: v === choice.font }, l)));
    const aspectSel = h('select', { onchange: () => { choice.aspect = aspectSel.value; tryIt(); } }, ASPECTS.map(([v, l]) => h('option', { value: v, selected: v === choice.aspect }, l)));
    const ok = await modal('Theme', (close) => {
      setTimeout(() => { drawGallery(); drawColors(); tryIt(); }, 0);
      return h('div', { class: 'tp' },
        h('div', { class: 'tp-left' },
          h('h4', {}, 'Design'), gallery,
          h('h4', {}, 'Colours'), colors),
        h('div', { class: 'tp-right' },
          big, bigNote,
          h('label', { class: 'field' }, h('span', {}, 'Fonts'), fontSel),
          h('label', { class: 'field' }, h('span', {}, 'Slide shape'), aspectSel),
          h('p', { class: 'muted small' }, 'The theme is set with \\usetheme, \\usecolortheme and \\usefonttheme in the preamble; anything else you set there stays.'),
          h('div', { class: 'row end' },
            h('button', { class: 'btn', type: 'button', onclick: () => close(false) }, 'Cancel'),
            h('button', { class: 'btn primary', type: 'button', disabled: !this.ctx.canEdit(), onclick: () => close(true) }, 'Apply'))));
    }, { size: 'xl' });
    observer.disconnect();
    if (!ok) return;
    const kinds = Object.keys(choice).filter((k) => choice[k] !== initial[k]);
    if (!kinds.length) return;
    this.edit((text) => {
      let t = text;
      const all = [];
      // apply one after another on the evolving text, then express as one change of the preamble
      for (const k of kinds) {
        const cs = setDesign(t, k, choice[k]);
        for (const c of [...cs].sort((a, b) => b.from - a.from)) t = t.slice(0, c.from) + c.insert + t.slice(c.to);
      }
      const end = parseDeck(text).bodyStart;
      const newEnd = parseDeck(t).bodyStart;
      all.push({ from: 0, to: end, insert: t.slice(0, newEnd) });
      return minimal(text, all[0]);
    });
  }

  // ------------------------------------------------------------ animations
  async animationsPanel() {
    await this.loadMain();
    const f = this.deck?.frames[this.current];
    if (!f) return;
    const canEdit = this.ctx.canEdit();
    const rows = f.animations.map((a) => {
      const d = describeAnimation(a);
      const click = a.kind !== 'pause' && a.spec !== undefined ? specClick(a.spec) : null;
      const setClick = (c) => this.edit((text) => {
        const deck = parseDeck(text);
        const fr = deck.frames[f.index];
        const cur = fr?.animations.find((x) => x.from === a.from && x.name === a.name);
        if (!cur) return null;
        const single = /^\s*\d+\s*$/.test(cur.spec);
        return [{ from: cur.specFrom, to: cur.specTo, insert: single ? String(c + 1) : `${c + 1}-` }];
      }, { select: f.index }).then(() => setTimeout(() => this.animationsPanel(), 50));
      const removeIt = () => this.edit((text) => {
        const deck = parseDeck(text);
        const cur = deck.frames[f.index]?.animations.find((x) => x.from === a.from && x.name === a.name);
        if (!cur) return null;
        if (cur.kind === 'pause') {
          let { from, to } = cur;
          const ls = text.lastIndexOf('\n', from - 1) + 1;
          const le = text.indexOf('\n', to);
          if (!text.slice(ls, from).trim() && !text.slice(to, le < 0 ? text.length : le).trim()) { from = ls; to = le < 0 ? text.length : le + 1; }
          return [{ from, to, insert: '' }];
        }
        if (cur.kind === 'list') return [{ from: cur.from, to: cur.to, insert: '' }];
        if (cur.name === 'only' || cur.name === 'uncover' || cur.name === 'visible' || cur.name === 'onslide') {
          // \only<2>{X} -> X stays visible always: drop the command but keep its argument
          const after = text.slice(cur.to);
          if (after.startsWith('{')) return [{ from: cur.cmdFrom, to: cur.to + 1, insert: '{' }];
          return [{ from: cur.cmdFrom, to: cur.to, insert: '' }];
        }
        return [{ from: cur.from, to: cur.to, insert: '' }];
      }, { select: f.index }).then(() => setTimeout(() => this.animationsPanel(), 50));
      return h('div', { class: 'an-row' },
        h('button', { class: 'an-main', type: 'button', onclick: () => this.ctx.selectRange(a.kind === 'pause' ? a.from : a.cmdFrom ?? a.from, a.to) },
          h('span', { class: 'an-what' }, d.what, a.preview ? h('span', { class: 'muted' }, ` “${a.preview}”`) : null),
          h('span', { class: 'an-when small' }, d.when)),
        canEdit && click !== null && h('span', { class: 'an-step' },
          h('button', { class: 'icon-btn tiny', type: 'button', 'aria-label': 'Earlier', disabled: click <= 0, onclick: () => setClick(click - 1) }, icon('minus', 12)),
          h('span', { class: 'small', title: 'Click number' }, click === 0 ? 'start' : `click ${click}`),
          h('button', { class: 'icon-btn tiny', type: 'button', 'aria-label': 'Later', onclick: () => setClick(click + 1) }, icon('plus', 12))),
        canEdit && h('button', { class: 'icon-btn tiny', type: 'button', 'aria-label': 'Remove animation', title: 'Remove (show it from the start)', onclick: removeIt }, icon('x', 13)));
    });
    const lists = [...this.text.slice(f.bodyFrom, f.bodyTo).matchAll(/\\begin\s*\{(itemize|enumerate)\}(?!\s*\[\s*<)/g)];
    const oneByOne = () => this.edit((text) => {
      const deck = parseDeck(text);
      const fr = deck.frames[f.index];
      const m = [...text.slice(fr.bodyFrom, fr.bodyTo).matchAll(/\\begin\s*\{(itemize|enumerate)\}(?!\s*\[\s*<)/g)];
      return m.map((x) => ({ from: fr.bodyFrom + x.index + x[0].length, to: fr.bodyFrom + x.index + x[0].length, insert: '[<+->]' }));
    }, { select: f.index }).then(() => setTimeout(() => this.animationsPanel(), 50));
    const addPause = async () => {
      const view = await this.ctx.openMain();
      if (!view) return;
      const pos = view.state.selection.main.head;
      const fr = frameAt(parseDeck(view.state.doc.toString()), pos);
      if (!fr || pos < fr.bodyFrom || pos > fr.bodyTo) { toast('Put the cursor inside the slide’s code where the pause should go.', 'info'); return; }
      view.dispatch({ changes: { from: pos, insert: '\\pause ' }, selection: { anchor: pos + 7 }, userEvent: 'input.slides' });
      view.focus();
      this.refreshText();
      setTimeout(() => this.animationsPanel(), 50);
    };
    popover(this.animBtn, h('div', { class: 'an' },
      h('div', { class: 'an-head' }, h('strong', {}, 'Animations'), h('span', { class: 'muted small' }, ` · slide ${f.index + 1}${f.titleText ? `: ${f.titleText}` : ''}`)),
      rows.length ? rows : h('p', { class: 'muted small' }, 'Nothing on this slide appears on click yet.'),
      canEdit && h('div', { class: 'an-actions' },
        lists.length > 0 && h('button', { class: 'btn small', type: 'button', onclick: oneByOne }, icon('list', 13), 'Points appear one by one'),
        h('button', { class: 'btn small', type: 'button', onclick: addPause }, icon('pause', 13), 'Pause at the cursor')),
      h('p', { class: 'muted small an-help' }, 'In Beamer, slide 1 is shown before any click; “click 2” means the second click. Hand-written overlays (\\only, \\uncover, \\item<…>, \\pause) are listed here too.')),
    { className: 'an-pop' });
  }

  // ------------------------------------------------------------ presenting
  presentMenu() {
    menu(this.presentBtn, [
      { label: 'From the beginning', icon: 'play', onClick: () => this.present({ from: 'start' }) },
      { label: 'From this slide', icon: 'play', onClick: () => this.present({ from: 'current' }) },
      '-',
      { label: 'Presenter view', icon: 'presenter', hint: 'notes, next slide and a timer; the slides open in a second window', onClick: () => this.present({ from: 'current', presenter: true }) },
    ]);
  }

  async present({ from, presenter = false }) {
    // Make sure the PDF is up to date and we know which page is which slide.
    if (this.dirty || !this.pdf || !this.map) {
      toast('Compiling the latest version…');
      await this.ctx.compile();
    }
    if (!this.pdf || !this.map?.frames) { toast('Compile the presentation first.', 'error'); return; }
    let page = 1;
    if (from === 'current') {
      const f = this.deck.frames[this.current];
      const t = f && this.thumbFor(f);
      const m = this.map.frames.find((x) => x.key === frameKey(this.text, f)) || this.map.frames[this.current];
      page = m?.pages?.[0] || t?.page || 1;
    }
    startPresentation({
      projectId: this.ctx.projectId,
      pdfUrl: this.ctx.pdfUrl(),
      doc: this.pdf,
      frames: this.map.frames,
      startPage: page,
      presenter,
      onSlide: (p) => {
        const i = this.map.frames.findIndex((x) => x.pages && x.pages[0] <= p && p <= x.pages[1]);
        if (i >= 0 && i !== this.current) { this.current = i; this.markCurrent(); }
      },
    });
  }
}

/** Shrink a whole-range replacement to the part that actually changed. */
function minimal(text, { from, to, insert }) {
  const old = text.slice(from, to);
  let a = 0;
  while (a < old.length && a < insert.length && old[a] === insert[a]) a++;
  let b = 0;
  while (b < old.length - a && b < insert.length - a && old[old.length - 1 - b] === insert[insert.length - 1 - b]) b++;
  return [{ from: from + a, to: to - b, insert: insert.slice(a, insert.length - b) }];
}
