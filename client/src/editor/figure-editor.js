// Image dialog: add images (upload, paste, drop or pick from the project), size, rotate, mirror,
// crop, frame, lay out (in line, floating figure, text wrap), caption and label, several images
// side by side. Shows a live page preview and writes clean LaTeX (see figure-latex.js).
import * as pdfjs from 'pdfjs-dist/build/pdf.mjs';
import { h, clear, icon, modal, toast } from '../dom.js';
import { api } from '../api.js';
import { defaultFigure, defaultImage, figureCode, figurePackages, autoLabel } from './figure-latex.js';

export const FIGURE_EXT = /\.(png|jpe?g|pdf|eps)$/i;
const PREVIEWABLE = /\.(png|jpe?g|gif|webp|pdf)$/i;
const LAYOUTS = [
  ['inline', 'In line with text', 'Sits in the text where you put it, like a big letter.'],
  ['float', 'Figure', 'Numbered, with a caption. LaTeX places it where it fits best.'],
  ['wrap-left', 'Text wraps (image left)', 'Image on the left, text flows around it.'],
  ['wrap-right', 'Text wraps (image right)', 'Image on the right, text flows around it.'],
];
const PLACEMENTS = [
  ['htbp', 'Best place (recommended)'], ['tbp', 'Top or bottom of a page'], ['t', 'Top of a page'], ['b', 'Bottom of a page'],
  ['H', 'Exactly here (never moves)'], ['p', 'On a page of its own'],
];

// ------------------------------------------------------------------ image loading

const drawables = new Map(); // key -> Promise<{ source, w, h } | null>

async function rasterise(blob, name) {
  if (/\.pdf$/i.test(name) || blob.type === 'application/pdf') {
    const task = pdfjs.getDocument({ data: new Uint8Array(await blob.arrayBuffer()), isEvalSupported: false });
    const doc = await task.promise;
    const page = await doc.getPage(1);
    const vp1 = page.getViewport({ scale: 1 });
    const viewport = page.getViewport({ scale: Math.min(3, 1400 / vp1.width) });
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(viewport.width);
    canvas.height = Math.round(viewport.height);
    await page.render({ canvas, viewport }).promise;
    task.destroy();
    return { source: canvas, w: canvas.width, h: canvas.height };
  }
  if (!PREVIEWABLE.test(name) && !/^image\//.test(blob.type)) return null;
  const bmp = await createImageBitmap(blob);
  return { source: bmp, w: bmp.width, h: bmp.height };
}

function loadDrawable(key, getBlob, name) {
  if (!drawables.has(key)) drawables.set(key, getBlob().then((b) => rasterise(b, name)).catch(() => null));
  return drawables.get(key);
}

/** Draw an image with crop → rotation → mirror applied, as LaTeX will. */
function renderImage(canvas, d, im, maxPx = 900) {
  const ctx = canvas.getContext('2d');
  if (!d) {
    canvas.width = 400; canvas.height = 260;
    ctx.fillStyle = '#e8ece9'; ctx.fillRect(0, 0, 400, 260);
    ctx.fillStyle = '#6b746f'; ctx.font = '15px system-ui'; ctx.textAlign = 'center';
    ctx.fillText('No preview for this file type', 200, 135);
    return;
  }
  const c = im.crop || { l: 0, r: 0, t: 0, b: 0 };
  const sx = c.l * d.w; const sy = c.t * d.h;
  const sw = Math.max(1, d.w * (1 - c.l - c.r)); const sh = Math.max(1, d.h * (1 - c.t - c.b));
  const a = ((im.angle || 0) * Math.PI) / 180;
  const bw = Math.abs(sw * Math.cos(a)) + Math.abs(sh * Math.sin(a));
  const bh = Math.abs(sw * Math.sin(a)) + Math.abs(sh * Math.cos(a));
  const k = Math.min(1, maxPx / Math.max(bw, bh));
  canvas.width = Math.max(1, Math.round(bw * k));
  canvas.height = Math.max(1, Math.round(bh * k));
  ctx.save();
  ctx.translate(canvas.width / 2, canvas.height / 2);
  if (im.flip) ctx.scale(-1, 1);
  ctx.rotate(-a); // LaTeX angles turn anticlockwise
  ctx.drawImage(d.source, sx, sy, sw, sh, (-sw * k) / 2, (-sh * k) / 2, sw * k, sh * k);
  ctx.restore();
}

function safeName(name) {
  const dot = name.lastIndexOf('.');
  const base = (dot > 0 ? name.slice(0, dot) : name).normalize('NFKD').replace(/[̀-ͯ]/g, '').replace(/[^A-Za-z0-9_-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60) || 'image';
  const ext = (dot > 0 ? name.slice(dot + 1) : 'png').toLowerCase().replace('jpeg', 'jpg');
  return `${base}.${ext}`;
}

// ------------------------------------------------------------------ the dialog

/**
 * ctx: { projectId, editor, files: [paths], initial: figure | null, range: {from, to} | null,
 *        dropped: File[] }
 */
export function openFigureEditor(ctx) {
  const editing = !!ctx.initial;
  const fig = ctx.initial ? structuredClone(ctx.initial) : defaultFigure();
  const local = new Map(); // pending path -> File (uploaded on insert)
  let selected = 0;
  let cropMode = false;
  let labelEdited = editing && !!fig.label;
  let draw = () => {}; // set once the dialog is built
  if (!editing) fig.label = '';

  const keyOf = (im) => (local.has(im.path) ? `local:${im.path}:${local.get(im.path).size}` : `project:${ctx.projectId}:${im.path}`);
  const blobOf = (im) => (local.has(im.path)
    ? async () => local.get(im.path)
    : async () => (await fetch(`/api/projects/${ctx.projectId}/file?path=${encodeURIComponent(im.path)}&raw=1`)).blob());

  function addFiles(files) {
    const taken = new Set([...ctx.files, ...local.keys()]);
    for (const f of files) {
      let name = f.name && f.name !== 'image.png' ? safeName(f.name) : `pasted-${new Date().toISOString().slice(0, 19).replace(/[-:T]/g, '')}.${(f.type.split('/')[1] || 'png').replace('jpeg', 'jpg')}`;
      let path = `figures/${name}`;
      for (let n = 2; taken.has(path); n++) path = `figures/${name.replace(/(\.[^.]+)$/, `-${n}$1`)}`;
      taken.add(path);
      local.set(path, f);
      addImage(path);
    }
  }
  function addImage(path) {
    const im = defaultImage(path);
    if (fig.images.length >= 1) { im.width = 100; if (fig.images.length === 1 && fig.images[0].width != null && fig.images[0].unit === '%') fig.images[0].width = 100; }
    fig.images.push(im);
    if (fig.images.length > 1) fig.layout = 'float';
    if (fig.images.length === 2) fig.panelLabels = true;
    selected = fig.images.length - 1;
    syncLabel();
    draw();
  }
  function syncLabel() { if (!labelEdited) fig.label = fig.caption.trim() || fig.images.length ? autoLabel(fig) : ''; }

  return modal(editing ? 'Edit image' : 'Insert image', (close) => {
    const previewHost = h('div', { class: 'fe-page-wrap' });
    const strip = h('div', { class: 'fe-strip' });
    const panel = h('div', { class: 'fe-settings' });
    const code = h('pre', { class: 'fe-code' });
    const err = h('p', { class: 'form-error', role: 'alert' });
    const insertBtn = h('button', { class: 'btn primary', type: 'button' }, editing ? 'Update image' : 'Insert image');
    const fileInput = h('input', { type: 'file', accept: 'image/png,image/jpeg,application/pdf,.eps', multiple: true, hidden: true });
    fileInput.addEventListener('change', () => { addFiles([...fileInput.files]); fileInput.value = ''; });

    const root = h('div', { class: 'fe' },
      h('div', { class: 'fe-main' }, h('div', { class: 'fe-left' }, strip, previewHost), panel),
      h('details', { class: 'fe-code-box' }, h('summary', {}, 'LaTeX code'), code),
      err,
      h('div', { class: 'row end' }, fileInput, h('button', { class: 'btn', type: 'button', onclick: () => close() }, 'Cancel'), insertBtn));

    // Drop or paste images anywhere in the dialog.
    root.addEventListener('dragover', (e) => { if ([...e.dataTransfer.items].some((i) => i.kind === 'file')) { e.preventDefault(); root.classList.add('drop'); } });
    root.addEventListener('dragleave', (e) => { if (!root.contains(e.relatedTarget)) root.classList.remove('drop'); });
    root.addEventListener('drop', (e) => { e.preventDefault(); root.classList.remove('drop'); addFiles([...e.dataTransfer.files].filter((f) => /^image\/|pdf/.test(f.type) || FIGURE_EXT.test(f.name))); });
    root.addEventListener('paste', (e) => {
      const files = [...(e.clipboardData?.files || [])].filter((f) => /^image\//.test(f.type));
      if (files.length) { e.preventDefault(); addFiles(files); }
    });

    function chooseFromProject(anchorBtn) {
      const imgs = ctx.files.filter((p) => FIGURE_EXT.test(p));
      const list = h('div', { class: 'fe-pick' },
        imgs.length ? imgs.map((p) => h('button', { class: 'fe-pick-item', type: 'button', title: p, onclick: () => { pick.remove(); addImage(p); } },
          /\.(png|jpe?g)$/i.test(p) ? h('img', { src: `/api/projects/${ctx.projectId}/file?path=${encodeURIComponent(p)}&raw=1`, alt: '', loading: 'lazy' }) : h('span', { class: 'fe-pick-ext' }, p.split('.').pop().toUpperCase()),
          h('span', {}, p))) : h('p', { class: 'muted pad' }, 'No images in this project yet.'));
      const pick = h('div', { class: 'menu-pop fe-pick-pop' }, list);
      document.body.append(pick);
      const r = anchorBtn.getBoundingClientRect();
      Object.assign(pick.style, { left: `${Math.max(8, Math.min(r.left, innerWidth - pick.offsetWidth - 8))}px`, top: `${Math.min(r.bottom + 4, innerHeight - pick.offsetHeight - 8)}px` });
      const away = (e) => { if (!pick.contains(e.target)) { pick.remove(); document.removeEventListener('mousedown', away, true); } };
      setTimeout(() => document.addEventListener('mousedown', away, true), 0);
    }
    const addButtons = () => {
      const fromProject = h('button', { class: 'btn small', type: 'button', onclick: () => chooseFromProject(fromProject) }, icon('folder', 14), 'From this project');
      return [h('button', { class: 'btn small', type: 'button', onclick: () => fileInput.click() }, icon('upload', 14), 'Upload'), fromProject];
    };

    // ---------------------------------------------------------- preview
    function drawStrip() {
      if (fig.images.length < 2) return clear(strip, fig.images.length ? h('div', { class: 'fe-strip-actions' }, h('span', { class: 'muted small' }, 'Add more images to show them side by side:'), ...addButtons()) : null);
      clear(strip, fig.images.map((im, i) => h('div', { class: `fe-thumb ${i === selected ? 'on' : ''}` },
        h('button', { class: 'fe-thumb-main', type: 'button', title: im.path, onclick: () => { selected = i; cropMode = false; draw(); } }, `(${String.fromCharCode(97 + i)}) ${im.path.split('/').pop()}`),
        h('button', { class: 'icon-btn small', type: 'button', title: 'Move left', disabled: i === 0, onclick: () => { [fig.images[i - 1], fig.images[i]] = [fig.images[i], fig.images[i - 1]]; selected = i - 1; draw(); } }, '‹'),
        h('button', { class: 'icon-btn small', type: 'button', title: 'Move right', disabled: i === fig.images.length - 1, onclick: () => { [fig.images[i + 1], fig.images[i]] = [fig.images[i], fig.images[i + 1]]; selected = i + 1; draw(); } }, '›'),
        h('button', { class: 'icon-btn small', type: 'button', title: 'Remove', onclick: () => { fig.images.splice(i, 1); selected = Math.max(0, Math.min(selected, fig.images.length - 1)); draw(); } }, icon('x', 12)))),
      ...addButtons());
    }

    function imageNode(im, i) {
      const canvas = h('canvas', { class: `fe-img ${im.frame ? 'framed' : ''}` });
      loadDrawable(keyOf(im), blobOf(im), im.path).then((d) => renderImage(canvas, d, im));
      return h('button', { class: `fe-figimg ${i === selected && fig.images.length > 1 ? 'sel' : ''}`, type: 'button', title: 'Select', onclick: () => { selected = i; cropMode = false; draw(); } }, canvas);
    }
    const lines = (n, cls = '') => Array.from({ length: n }, (_, i) => h('div', { class: `fe-line ${cls}`, style: { width: `${i === n - 1 ? 62 : 100}%` } }));
    const pct = (im) => (im.width == null ? 'auto' : im.unit === '%' ? `${Math.min(100, im.width)}%` : `${Math.min(100, (im.width / 15) * 100)}%`); // ~15 cm text width

    function drawPreview() {
      if (!fig.images.length) {
        return clear(previewHost, h('div', { class: 'fe-empty' },
          icon('image', 34), h('strong', {}, 'Drop images here, paste a screenshot, or choose one'),
          h('div', { class: 'row center' }, ...addButtons()),
          h('p', { class: 'muted small' }, 'PNG, JPG and PDF images. Several images become panels (a), (b)… of one figure.')));
      }
      if (cropMode) return drawCrop();
      const capText = fig.caption.trim() ? h('span', {}, h('strong', {}, 'Figure 1: '), fig.caption) : h('span', { class: 'muted' }, h('strong', {}, 'Figure 1: '), 'add a caption →');
      let figure;
      if (fig.images.length > 1) {
        const cols = Math.max(1, Math.min(4, fig.columns));
        figure = h('div', { class: 'fe-fig' },
          h('div', { class: 'fe-grid', style: { gridTemplateColumns: `repeat(${cols}, 1fr)` } }, fig.images.map((im, i) => h('div', { class: 'fe-panel' },
            h('div', { style: { width: pct({ ...im, width: im.width ?? 100 }), margin: '0 auto' } }, imageNode(im, i)),
            (fig.panelLabels || im.subcaption) && h('div', { class: 'fe-subcap' }, `(${String.fromCharCode(97 + i)}) ${im.subcaption || ''}`)))),
          h('div', { class: 'fe-cap' }, capText));
      } else {
        const im = fig.images[0];
        const imgBox = h('div', { class: 'fe-imgbox', style: { width: fig.layout.startsWith('wrap') ? '100%' : pct(im) } }, imageNode(im, 0));
        if (fig.layout === 'inline') {
          figure = h('div', { class: `fe-inline align-${fig.align}` }, imgBox, fig.caption.trim() && h('div', { class: 'fe-cap' }, capText));
        } else if (fig.layout.startsWith('wrap')) {
          figure = h('div', { class: `fe-wrapbox ${fig.layout}`, style: { width: im.unit === '%' ? `${Math.min(90, im.width || 40)}%` : pct(im) } }, imgBox, h('div', { class: 'fe-cap' }, capText));
        } else {
          figure = h('div', { class: `fe-fig align-${fig.align}` }, imgBox, h('div', { class: 'fe-cap' }, capText));
        }
      }
      const where = fig.layout === 'float' ? { htbp: 'LaTeX puts it where it fits best', tbp: 'at the top or bottom of a page', t: 'at the top of a page', b: 'at the bottom of a page', H: 'exactly here', p: 'on a page of its own' }[fig.placement] || '' : '';
      clear(previewHost,
        h('div', { class: 'fe-page' },
          h('div', { class: 'fe-para' }, lines(3)),
          fig.layout.startsWith('wrap') ? h('div', { class: 'fe-para clearfix' }, figure, lines(9)) : figure,
          h('div', { class: 'fe-para' }, lines(3))),
        h('p', { class: 'muted small fe-note' }, fig.layout === 'float' ? `Preview of the figure. In the PDF, ${where}.` : fig.layout === 'inline' ? 'The image stays exactly where it is in the text.' : 'Text flows around the image. Best for narrow images in long paragraphs.'));
    }

    function drawCrop() {
      const im = fig.images[selected];
      const canvas = h('canvas', { class: 'fe-crop-img' });
      const box = h('div', { class: 'fe-crop-box' }, ...['n', 's', 'e', 'w', 'ne', 'nw', 'se', 'sw'].map((d) => h('span', { class: `fe-handle h-${d}`, dataset: { dir: d } })));
      const shade = h('div', { class: 'fe-crop-shade' });
      const stage = h('div', { class: 'fe-crop-stage' }, canvas, shade, box);
      const place = () => {
        const c = im.crop;
        Object.assign(box.style, { left: `${c.l * 100}%`, top: `${c.t * 100}%`, right: `${c.r * 100}%`, bottom: `${c.b * 100}%` });
        shade.style.clipPath = `polygon(0 0, 100% 0, 100% 100%, 0 100%, 0 ${c.t * 100}%, ${c.l * 100}% ${c.t * 100}%, ${c.l * 100}% ${100 - c.b * 100}%, ${100 - c.r * 100}% ${100 - c.b * 100}%, ${100 - c.r * 100}% ${c.t * 100}%, 0 ${c.t * 100}%)`;
      };
      loadDrawable(keyOf(im), blobOf(im), im.path).then((d) => { renderImage(canvas, d, { ...im, crop: { l: 0, r: 0, t: 0, b: 0 }, angle: 0, flip: false }, 1100); place(); });
      let drag = null;
      stage.addEventListener('pointerdown', (e) => {
        const dir = e.target.dataset?.dir || (e.target === box ? 'move' : null);
        if (!dir) return;
        e.preventDefault();
        stage.setPointerCapture(e.pointerId);
        drag = { dir, x: e.clientX, y: e.clientY, start: { ...im.crop }, rect: stage.getBoundingClientRect() };
      });
      stage.addEventListener('pointermove', (e) => {
        if (!drag) return;
        const dx = (e.clientX - drag.x) / drag.rect.width;
        const dy = (e.clientY - drag.y) / drag.rect.height;
        const s = drag.start; const c = { ...s }; const MIN = 0.05;
        const clamp = (v) => Math.max(0, Math.min(0.95, v));
        if (drag.dir === 'move') {
          const mx = Math.max(-s.l, Math.min(s.r, dx)); const my = Math.max(-s.t, Math.min(s.b, dy));
          Object.assign(c, { l: s.l + mx, r: s.r - mx, t: s.t + my, b: s.b - my });
        } else {
          if (drag.dir.includes('w')) c.l = clamp(Math.min(s.l + dx, 1 - s.r - MIN));
          if (drag.dir.includes('e')) c.r = clamp(Math.min(s.r - dx, 1 - s.l - MIN));
          if (drag.dir.includes('n')) c.t = clamp(Math.min(s.t + dy, 1 - s.b - MIN));
          if (drag.dir.includes('s')) c.b = clamp(Math.min(s.b - dy, 1 - s.t - MIN));
        }
        im.crop = c;
        place();
        drawCode();
      });
      const end = () => { if (drag) { drag = null; drawPanel(); } };
      stage.addEventListener('pointerup', end);
      stage.addEventListener('pointercancel', end);
      clear(previewHost, h('div', { class: 'fe-crop' }, stage,
        h('div', { class: 'row center' },
          h('span', { class: 'muted small' }, 'Drag the edges or corners; drag inside to move.'),
          h('button', { class: 'btn small', type: 'button', onclick: () => { im.crop = { l: 0, r: 0, t: 0, b: 0 }; place(); drawPanel(); drawCode(); } }, 'Reset'),
          h('button', { class: 'btn small primary', type: 'button', onclick: () => { cropMode = false; draw(); } }, 'Done'))));
    }

    // ---------------------------------------------------------- settings
    const seg = (options, value, onPick, label) => h('div', { class: 'te-seg', role: 'radiogroup', 'aria-label': label }, options.map(([v, text, ic, title]) => h('button', {
      class: `te-seg-btn ${value === v ? 'on' : ''}`, type: 'button', role: 'radio', 'aria-checked': String(value === v), title: title || text,
      onclick: () => { onPick(v); draw(); },
    }, ic && icon(ic, 14), ic ? null : text)));
    const section = (title, ...kids) => h('section', { class: 'fe-sec' }, h('h4', {}, title), ...kids);

    function drawPanel() {
      if (!fig.images.length) return clear(panel, h('p', { class: 'muted small' }, 'Settings appear once an image is added.'));
      const im = fig.images[selected];
      const multi = fig.images.length > 1;

      const layoutCards = h('div', { class: 'fe-layouts' }, LAYOUTS.map(([v, title, desc]) => h('button', {
        class: `fe-layout ${fig.layout === v ? 'on' : ''}`, type: 'button', disabled: multi && v !== 'float', title: multi && v !== 'float' ? 'Several images always form one figure' : desc,
        onclick: () => {
          fig.layout = v;
          if (v.startsWith('wrap') && im.unit === '%' && (im.width == null || im.width > 60)) im.width = 40;
          draw();
        },
      }, h('span', { class: `fe-layout-ico ico-${v}` }, h('i'), h('b'), h('b'), h('b')), h('span', {}, title))));

      const width = im.width ?? 100;
      const slider = h('input', { type: 'range', min: im.unit === '%' ? 5 : 1, max: im.unit === '%' ? 100 : 20, step: im.unit === '%' ? 1 : 0.1, value: width, 'aria-label': 'Width' });
      const numIn = h('input', { type: 'number', min: 1, max: im.unit === '%' ? 100 : 40, step: im.unit === '%' ? 1 : 0.1, value: im.width ?? '', placeholder: 'auto', 'aria-label': 'Width value' });
      const setW = (v) => { im.width = v === '' ? null : Math.max(0.5, Number(v)); slider.value = im.width ?? 100; numIn.value = im.width ?? ''; drawPreview(); drawCode(); };
      slider.addEventListener('input', () => setW(slider.value));
      numIn.addEventListener('change', () => setW(numIn.value));
      const sizeNote = multi ? 'of its panel' : fig.layout.startsWith('wrap') ? 'of the text width (the wrapped box)' : 'of the text width';

      const angleIn = h('input', { type: 'number', step: 1, value: im.angle || 0, 'aria-label': 'Angle in degrees', class: 'fe-angle' });
      angleIn.addEventListener('change', () => { im.angle = ((Number(angleIn.value) % 360) + 360) % 360; if (im.angle > 180) im.angle -= 360; draw(); });

      const crop = im.crop || {};
      const cropped = ['l', 'r', 't', 'b'].some((k) => crop[k] > 0.0005);

      const capIn = h('input', { type: 'text', value: fig.caption, placeholder: multi ? 'Caption for the whole figure' : 'What the image shows', 'aria-label': 'Caption' });
      capIn.addEventListener('input', () => { fig.caption = capIn.value; syncLabel(); labelIn.value = fig.label; drawPreview(); drawCode(); });
      const labelIn = h('input', { type: 'text', value: fig.label, class: 'mono', 'aria-label': 'Label', placeholder: 'fig:name' });
      labelIn.addEventListener('input', () => { fig.label = labelIn.value; labelEdited = labelIn.value.trim() !== ''; drawCode(); });
      const subIn = h('input', { type: 'text', value: im.subcaption || '', placeholder: `Caption of panel (${String.fromCharCode(97 + selected)})`, 'aria-label': 'Panel caption' });
      subIn.addEventListener('input', () => { im.subcaption = subIn.value; if (!im.sublabelEdited && fig.label) im.sublabel = `${fig.label}-${String.fromCharCode(97 + selected)}`; drawPreview(); drawCode(); });

      const placementSel = h('select', { 'aria-label': 'Position' }, PLACEMENTS.map(([v, t]) => h('option', { value: v, selected: fig.placement === v }, t)));
      placementSel.addEventListener('change', () => { fig.placement = placementSel.value; draw(); });

      clear(panel,
        section('Layout', layoutCards,
          fig.layout === 'float' && h('label', { class: 'fe-row' }, 'Position', placementSel),
          fig.layout === 'float' && h('label', { class: 'te-check' }, h('input', { type: 'checkbox', checked: fig.star, onchange: (e) => { fig.star = e.target.checked; drawCode(); } }), 'Span both columns (two-column documents)'),
          (fig.layout === 'float' || fig.layout === 'inline') && h('div', { class: 'fe-row' }, 'Align', seg([['left', 'Left', 'align-left'], ['center', 'Centre', 'align-center'], ['right', 'Right', 'align-right']], fig.align, (v) => { fig.align = v; }, 'Alignment')),
          multi && h('div', { class: 'fe-row' }, 'Per row', seg([1, 2, 3, 4].map((n) => [n, String(n)]), fig.columns, (v) => { fig.columns = v; }, 'Images per row'))),
        section(multi ? `Image (${String.fromCharCode(97 + selected)}): ${im.path.split('/').pop()}` : `Image: ${im.path.split('/').pop()}`,
          h('div', { class: 'fe-row' }, 'Size', slider, numIn,
            seg([['%', '%'], ['cm', 'cm']], im.unit, (u) => { if (u !== im.unit) { im.width = u === 'cm' ? Math.round(((im.width ?? 80) / 100) * 15 * 10) / 10 : Math.min(100, Math.round(((im.width ?? 8) / 15) * 100)); im.unit = u; } }, 'Unit')),
          h('p', { class: 'muted small fe-hint' }, im.unit === '%' ? `${im.width == null ? 'Original size' : `${Math.round(im.width)}%`} ${sizeNote}` : `${im.width} cm wide`,
            im.width != null && h('button', { class: 'linkish small', type: 'button', onclick: () => setW('') }, ' · use original size')),
          h('div', { class: 'fe-row' }, 'Rotate',
            h('button', { class: 'icon-btn small', type: 'button', title: 'Rotate left 90°', onclick: () => { im.angle = (((im.angle || 0) + 90 + 180) % 360) - 180; draw(); } }, icon('rotate-left', 15)),
            h('button', { class: 'icon-btn small', type: 'button', title: 'Rotate right 90°', onclick: () => { im.angle = (((im.angle || 0) - 90 + 540) % 360) - 180; draw(); } }, icon('rotate-right', 15)),
            angleIn, h('span', { class: 'muted small' }, '°'),
            h('button', { class: `icon-btn small ${im.flip ? 'on' : ''}`, type: 'button', title: 'Mirror', 'aria-pressed': String(!!im.flip), onclick: () => { im.flip = !im.flip; draw(); } }, icon('flip-h', 15))),
          h('div', { class: 'fe-row' }, 'Crop',
            h('button', { class: `btn small ${cropMode ? 'primary' : ''}`, type: 'button', onclick: () => { cropMode = !cropMode; draw(); } }, icon('crop', 14), cropMode ? 'Done' : cropped ? 'Adjust' : 'Crop…'),
            cropped && h('span', { class: 'muted small' }, `${Math.round((1 - crop.l - crop.r) * 100)}% × ${Math.round((1 - crop.t - crop.b) * 100)}% kept`),
            cropped && h('button', { class: 'linkish small', type: 'button', onclick: () => { im.crop = { l: 0, r: 0, t: 0, b: 0 }; draw(); } }, 'remove')),
          h('label', { class: 'te-check' }, h('input', { type: 'checkbox', checked: !!im.frame, onchange: (e) => { im.frame = e.target.checked; draw(); } }), 'Thin border'),
          multi && h('label', { class: 'fe-col' }, 'Panel caption', subIn)),
        section('Caption',
          h('label', { class: 'fe-col' }, fig.layout === 'inline' ? 'Caption (optional; numbers the image)' : 'Caption', capIn),
          (fig.caption.trim() || fig.layout !== 'inline') && h('label', { class: 'fe-col' }, h('span', {}, 'Label ', h('span', { class: 'muted small' }, '— refer to it with \\ref{', fig.label || 'fig:…', '}')), labelIn),
          multi && h('label', { class: 'te-check' }, h('input', { type: 'checkbox', checked: fig.panelLabels, onchange: (e) => { fig.panelLabels = e.target.checked; draw(); } }), 'Label the panels (a), (b), …')));
    }

    function drawCode() { code.textContent = fig.images.length ? figureCode(fig) : ''; insertBtn.disabled = !fig.images.length; }
    draw = () => { drawStrip(); drawPreview(); drawPanel(); drawCode(); };

    insertBtn.addEventListener('click', async () => {
      insertBtn.disabled = true;
      err.textContent = '';
      try {
        for (const im of fig.images) {
          if (local.has(im.path)) {
            await api.upload(`/api/projects/${ctx.projectId}/file?path=${encodeURIComponent(im.path)}`, local.get(im.path));
            local.delete(im.path);
          }
        }
        if (fig.images.length > 1 && fig.label) fig.images.forEach((im, i) => { if (!im.sublabel) im.sublabel = `${fig.label}-${String.fromCharCode(97 + i)}`; });
        if (!fig.caption.trim() && fig.layout === 'inline') fig.label = '';
        const latex = figureCode(fig);
        ctx.insert(latex, ctx.range);
        const r = await api.post(`/api/projects/${ctx.projectId}/preamble`, { packages: figurePackages(fig) }).catch((e) => ({ error: e }));
        if (r.error) toast(`Image inserted, but the preamble could not be updated: ${r.error.message}`, 'error');
        close(true);
      } catch (e) {
        err.textContent = e.message;
        insertBtn.disabled = false;
      }
    });

    if (ctx.dropped?.length) addFiles(ctx.dropped);
    draw();
    return root;
  }, { size: 'xl' });
}
