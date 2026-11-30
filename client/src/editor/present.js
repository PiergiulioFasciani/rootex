// Presenting a compiled Beamer PDF: full screen in this window, or a presenter view here
// (current and next slide, speaker notes, timer) with the slides in a second window that can
// be dragged to the projector.
import { h, clear, icon } from '../dom.js';

/** Render one page of a pdf.js document into a canvas of the given CSS width. */
export async function renderPage(doc, pageNo, cssWidth, canvas = document.createElement('canvas'), { maxHeight = Infinity } = {}) {
  const page = await doc.getPage(pageNo);
  const base = page.getViewport({ scale: 1 });
  const scaleCss = Math.min(cssWidth / base.width, maxHeight / base.height);
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  const vp = page.getViewport({ scale: scaleCss * dpr });
  canvas.width = Math.round(vp.width);
  canvas.height = Math.round(vp.height);
  canvas.style.aspectRatio = `${base.width} / ${base.height}`;
  canvas.style.width = `${Math.round(base.width * scaleCss)}px`;
  await page.render({ canvasContext: canvas.getContext('2d'), viewport: vp }).promise;
  return canvas;
}

const fmt = (ms) => {
  const s = Math.floor(ms / 1000);
  const hh = Math.floor(s / 3600);
  const mm = String(Math.floor((s % 3600) / 60)).padStart(hh ? 2 : 1, '0');
  return `${hh ? `${hh}:` : ''}${mm}:${String(s % 60).padStart(2, '0')}`;
};

/**
 * frames: [{ title, notes, pages: [first, last] }] from the slide map.
 * onSlide(page) is called as the presenter moves.
 */
export function startPresentation({ doc, frames, startPage = 1, presenter = false, onSlide }) {
  const total = doc.numPages;
  let page = Math.max(1, Math.min(total, startPage));
  let black = false;
  const frameOf = (p) => frames.find((f) => f.pages && f.pages[0] <= p && p <= f.pages[1]) || null;
  const slideNo = (p) => { const i = frames.findIndex((f) => f.pages && f.pages[0] <= p && p <= f.pages[1]); return i < 0 ? null : i + 1; };

  // ---- the audience's view: an element in some window (this one, or the second window)
  function audienceView(win) {
    const d = win.document;
    const canvas = d.createElement('canvas');
    const root = d.createElement('div');
    root.className = 'present-audience';
    Object.assign(root.style, { position: 'fixed', inset: '0', background: '#000', display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: '1000', cursor: 'none' });
    canvas.style.display = 'block';
    root.append(canvas);
    const hint = d.createElement('div');
    Object.assign(hint.style, { position: 'fixed', bottom: '16px', left: '50%', transform: 'translateX(-50%)', color: '#ddd', font: '14px system-ui, sans-serif', background: 'rgba(0,0,0,.6)', padding: '6px 12px', borderRadius: '6px', transition: 'opacity .6s' });
    hint.textContent = win === window ? 'Arrows or click to move · Esc to stop' : 'Click here to go full screen · drag this window to the projector first';
    root.append(hint);
    setTimeout(() => { hint.style.opacity = '0'; }, win === window ? 2500 : 8000);
    let moveTimer;
    root.addEventListener('mousemove', () => { root.style.cursor = 'default'; clearTimeout(moveTimer); moveTimer = setTimeout(() => { root.style.cursor = 'none'; }, 1500); });
    let rendering = Promise.resolve();
    const draw = () => {
      rendering = rendering.then(async () => {
        if (black) { canvas.style.visibility = 'hidden'; return; }
        canvas.style.visibility = 'visible';
        const off = d.createElement('canvas');
        await renderPage(doc, page, win.innerWidth, off, { maxHeight: win.innerHeight });
        canvas.width = off.width; canvas.height = off.height;
        canvas.style.width = off.style.width;
        canvas.getContext('2d').drawImage(off, 0, 0);
      }).catch(() => {});
    };
    win.addEventListener('resize', draw);
    return { root, draw, hint };
  }

  const go = (p) => {
    const next = Math.max(1, Math.min(total, p));
    if (next === page && !black) return;
    page = next;
    black = false;
    redraw();
    onSlide?.(page);
  };
  const keys = (e) => {
    if (['ArrowRight', 'ArrowDown', 'PageDown', ' ', 'Enter', 'n'].includes(e.key)) { e.preventDefault(); go(page + 1); }
    else if (['ArrowLeft', 'ArrowUp', 'PageUp', 'Backspace', 'p'].includes(e.key)) { e.preventDefault(); go(page - 1); }
    else if (e.key === 'Home') { e.preventDefault(); go(1); }
    else if (e.key === 'End') { e.preventDefault(); go(total); }
    else if (e.key === 'b' || e.key === '.') { e.preventDefault(); black = !black; redraw(); }
    else if (e.key === 'Escape') { e.preventDefault(); stop(); }
  };

  let views = [];
  let started = Date.now();
  let paused = 0;
  let pausedAt = null;
  let tick = null;
  let presenterUi = null;
  let second = null;

  if (!presenter) {
    const v = audienceView(window);
    document.body.append(v.root);
    v.root.addEventListener('click', () => go(page + 1));
    v.root.requestFullscreen?.().catch(() => {});
    views.push(v);
    const onFs = () => { if (!document.fullscreenElement && views.length) stop(); };
    document.addEventListener('fullscreenchange', onFs);
    views.cleanup = () => document.removeEventListener('fullscreenchange', onFs);
  } else {
    second = window.open('', 'rootex-audience', 'popup,width=1024,height=640');
    if (second) {
      second.document.title = 'Slides — RooTeX';
      second.document.body.style.margin = '0';
      second.document.body.style.background = '#000';
      const v = audienceView(second);
      second.document.body.replaceChildren(v.root);
      v.root.addEventListener('click', () => { if (!second.document.fullscreenElement) second.document.documentElement.requestFullscreen?.().catch(() => {}); else go(page + 1); });
      second.addEventListener('keydown', keys);
      second.addEventListener('beforeunload', () => { views = views.filter((x) => x !== v); second = null; drawPresenter(); });
      views.push(v);
    }
    presenterUi = buildPresenter();
    document.body.append(presenterUi.root);
  }
  document.addEventListener('keydown', keys, true);

  // ---- presenter view
  function buildPresenter() {
    const cur = h('div', { class: 'pv-cur' });
    const next = h('div', { class: 'pv-next' });
    const notes = h('div', { class: 'pv-notes' });
    const timer = h('span', { class: 'pv-timer' });
    const clock = h('span', { class: 'pv-clock muted' });
    const where = h('span', { class: 'pv-where' });
    const pauseBtn = h('button', { class: 'btn small', type: 'button', onclick: () => {
      if (pausedAt) { paused += Date.now() - pausedAt; pausedAt = null; } else pausedAt = Date.now();
      pauseBtn.textContent = pausedAt ? 'Resume' : 'Pause';
    } }, 'Pause');
    const second2 = h('p', { class: 'pv-warn small' });
    const root = h('div', { class: 'pv', role: 'dialog', 'aria-label': 'Presenter view' },
      h('div', { class: 'pv-top' },
        h('div', { class: 'pv-time' }, timer, h('button', { class: 'linkish small', type: 'button', onclick: () => { started = Date.now(); paused = 0; pausedAt = null; pauseBtn.textContent = 'Pause'; } }, 'Restart'), pauseBtn, clock),
        where,
        h('div', { class: 'row' },
          h('button', { class: 'btn small', type: 'button', title: 'Black screen (B)', onclick: () => { black = !black; redraw(); } }, 'Black screen'),
          h('button', { class: 'btn small primary', type: 'button', onclick: () => stop() }, 'End (Esc)'))),
      second2,
      h('div', { class: 'pv-main' },
        h('div', { class: 'pv-left' }, cur,
          h('div', { class: 'pv-nav' },
            h('button', { class: 'btn', type: 'button', onclick: () => go(page - 1) }, icon('chevron-left', 16), 'Back'),
            h('button', { class: 'btn primary', type: 'button', onclick: () => go(page + 1) }, 'Next', icon('chevron-right', 16)))),
        h('div', { class: 'pv-right' }, h('h4', {}, 'Next'), next, h('h4', {}, 'Notes'), notes)));
    tick = setInterval(() => {
      timer.textContent = fmt((pausedAt || Date.now()) - started - paused);
      clock.textContent = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
    }, 500);
    return { root, cur, next, notes, where, second2 };
  }

  let pvRender = Promise.resolve();
  function drawPresenter() {
    if (!presenterUi) return;
    const { cur, next, notes, where, second2 } = presenterUi;
    const f = frameOf(page);
    const n = slideNo(page);
    const steps = f ? f.pages[1] - f.pages[0] + 1 : 1;
    where.textContent = `${n ? `Slide ${n} of ${frames.length}` : `Page ${page} of ${total}`}${steps > 1 ? ` · step ${page - f.pages[0] + 1} of ${steps}` : ''}${black ? ' · screen is black' : ''}`;
    clear(notes, f?.notes?.length ? f.notes.map((t) => h('p', {}, t)) : h('p', { class: 'muted' }, 'No notes for this slide. Add them with \\note{…} inside the frame.'));
    second2.textContent = second ? '' : 'The slides window is closed (or was blocked by the browser): the audience sees this screen. Allow pop-ups for this site to use two windows.';
    pvRender = pvRender.then(async () => {
      const w = cur.clientWidth || 600;
      const hgt = cur.clientHeight || 400;
      const c = await renderPage(doc, page, w, undefined, { maxHeight: hgt });
      clear(cur, c);
      if (page < total) clear(next, await renderPage(doc, page + 1, next.clientWidth || 280, undefined, { maxHeight: 220 }));
      else clear(next, h('p', { class: 'muted small' }, 'End of the presentation.'));
    }).catch(() => {});
  }

  function redraw() {
    for (const v of views) v.draw();
    drawPresenter();
  }

  function stop() {
    document.removeEventListener('keydown', keys, true);
    for (const v of views) v.root.remove();
    views.cleanup?.();
    views = [];
    if (document.fullscreenElement) document.exitFullscreen?.().catch(() => {});
    if (second && !second.closed) second.close();
    presenterUi?.root.remove();
    clearInterval(tick);
  }

  redraw();
  onSlide?.(page);
  return { stop, go };
}
