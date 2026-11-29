// PDF preview built on pdf.js: lazily renders visible pages, keeps the scroll position
// across recompiles, and supports zoom. (SyncTeX click-to-source will hook in here.)
import * as pdfjs from 'pdfjs-dist/build/pdf.mjs';
import { h, clear, icon } from '../dom.js';

pdfjs.GlobalWorkerOptions.workerSrc = '/pdf.worker.min.mjs';

export class PdfViewer {
  constructor(container) {
    this.container = container;
    this.scale = 'fit'; // 'fit' (page width) or a number
    this.doc = null;
    this.pages = [];
    this.loadId = 0;
    this.zoomLabel = h('span', { class: 'zoom-label' }, '');
    this.controls = h('div', { class: 'pdf-zoom' },
      h('button', { class: 'icon-btn', title: 'Zoom out', 'aria-label': 'Zoom out', onclick: () => this.zoom(-1) }, icon('zoom-out')),
      this.zoomLabel,
      h('button', { class: 'icon-btn', title: 'Zoom in', 'aria-label': 'Zoom in', onclick: () => this.zoom(1) }, icon('zoom-in')),
      h('button', { class: 'btn small', title: 'Fit to width', onclick: () => this.setScale('fit') }, 'Fit'));
    this.scroller = h('div', { class: 'pdf-scroll' });
    this.empty = h('div', { class: 'pdf-empty' }, h('p', {}, 'No PDF yet.'), h('p', { class: 'muted small' }, 'Press Recompile or Ctrl+S.'));
    clear(container, this.scroller);
    this.scroller.append(this.empty);
    this.observer = new IntersectionObserver((entries) => {
      for (const e of entries) if (e.isIntersecting) this.renderPage(Number(e.target.dataset.page));
    }, { root: this.scroller, rootMargin: '600px 0px' });
    this.resizeObs = new ResizeObserver(() => { if (this.scale === 'fit' && this.doc) this.relayout(); });
    this.resizeObs.observe(this.scroller);
  }

  async load(url) {
    const id = ++this.loadId;
    const ratio = this.scroller.scrollHeight > 0 ? this.scroller.scrollTop / this.scroller.scrollHeight : 0;
    // In pdf.js the loading task owns the document; destroying it frees the worker memory.
    const task = pdfjs.getDocument({ url, isEvalSupported: false });
    let doc;
    try {
      doc = await task.promise;
    } catch (err) {
      task.destroy();
      if (id === this.loadId && !this.doc) this.showEmpty('No PDF yet.');
      return false;
    }
    if (id !== this.loadId) { task.destroy(); return false; }
    const oldTask = this.task;
    this.doc = doc;
    this.task = task;
    this.pageSizes = [];
    for (let i = 1; i <= doc.numPages; i++) {
      const p = await doc.getPage(i);
      const vp = p.getViewport({ scale: 1 });
      this.pageSizes.push({ w: vp.width, h: vp.height });
    }
    if (id !== this.loadId) return false;
    this.relayout(ratio);
    oldTask?.destroy();
    return true;
  }

  showEmpty(text) {
    this.doc = null;
    clear(this.scroller, this.empty);
    this.empty.firstChild.textContent = text;
  }

  effectiveScale(pageWidth) {
    if (this.scale !== 'fit') return this.scale;
    const avail = this.scroller.clientWidth - 32;
    return Math.max(0.25, avail / pageWidth);
  }

  relayout(ratio = null) {
    if (!this.doc) return;
    const keep = ratio ?? (this.scroller.scrollHeight ? this.scroller.scrollTop / this.scroller.scrollHeight : 0);
    this.observer.disconnect();
    this.pages = this.pageSizes.map((size, i) => {
      const s = this.effectiveScale(size.w);
      const el = h('div', { class: 'pdf-page', dataset: { page: String(i + 1) }, style: { width: `${size.w * s}px`, height: `${size.h * s}px` } });
      // Double-click a spot in the PDF to jump to the matching source line (SyncTeX).
      el.addEventListener('dblclick', (e) => {
        const r = el.getBoundingClientRect();
        this.onDoubleClick?.({ page: i + 1, x: (e.clientX - r.left) / s, y: (e.clientY - r.top) / s });
      });
      return { el, scale: s, rendered: false, task: null };
    });
    clear(this.scroller, this.pages.map((p) => p.el));
    for (const p of this.pages) this.observer.observe(p.el);
    this.scroller.scrollTop = keep * this.scroller.scrollHeight;
    this.zoomLabel.textContent = `${Math.round((this.pages[0]?.scale || 1) * 100)}%`;
  }

  async renderPage(n) {
    const entry = this.pages[n - 1];
    if (!entry || entry.rendered || !this.doc) return;
    entry.rendered = true;
    const doc = this.doc;
    const page = await doc.getPage(n);
    if (doc !== this.doc) return;
    const dpr = window.devicePixelRatio || 1;
    const viewport = page.getViewport({ scale: entry.scale * dpr });
    const canvas = h('canvas', { width: Math.floor(viewport.width), height: Math.floor(viewport.height) });
    canvas.style.width = '100%';
    canvas.style.height = '100%';
    try {
      entry.task = page.render({ canvas, viewport });
      await entry.task.promise;
      entry.el.querySelector('canvas')?.remove();
      entry.el.prepend(canvas); // keep any highlight overlays on top
    } catch { entry.rendered = false; }
  }

  /** Scroll to and briefly highlight SyncTeX boxes ({page, h, v, W, H} in PDF points). */
  highlight(boxes) {
    if (!boxes?.length || !this.pages.length) return;
    const page = boxes[0].page;
    const entry = this.pages[page - 1];
    if (!entry) return;
    this.scroller.querySelectorAll('.pdf-highlight').forEach((el) => el.remove());
    const s = entry.scale;
    const onPage = boxes.filter((b) => b.page === page);
    for (const b of onPage) {
      entry.el.append(h('div', {
        class: 'pdf-highlight',
        style: { left: `${b.h * s - 3}px`, top: `${(b.v - b.H) * s - 3}px`, width: `${Math.max(b.W * s, 30) + 6}px`, height: `${Math.max(b.H * s, 12) + 6}px` },
      }));
    }
    const top = entry.el.offsetTop + (onPage[0].v - onPage[0].H) * s - this.scroller.clientHeight / 3;
    this.scroller.scrollTo({ top: Math.max(0, top), behavior: 'smooth' });
    setTimeout(() => this.scroller.querySelectorAll('.pdf-highlight').forEach((el) => el.classList.add('fade')), 1800);
    setTimeout(() => this.scroller.querySelectorAll('.pdf-highlight.fade').forEach((el) => el.remove()), 2600);
  }

  zoom(dir) {
    const current = this.scale === 'fit' ? (this.pages[0]?.scale || 1) : this.scale;
    const steps = [0.5, 0.67, 0.8, 0.9, 1, 1.1, 1.25, 1.5, 1.75, 2, 2.5, 3];
    const next = dir > 0 ? steps.find((s) => s > current + 0.01) : [...steps].reverse().find((s) => s < current - 0.01);
    if (next) this.setScale(next);
  }

  setScale(s) { this.scale = s; this.relayout(); }

  destroy() {
    this.observer.disconnect();
    this.resizeObs.disconnect();
    this.task?.destroy();
  }
}
