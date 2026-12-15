// Tiny DOM helpers: no framework, just functions that build elements.

export function h(tag, props = {}, ...children) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props || {})) {
    if (v === undefined || v === null || v === false) continue;
    if (k === 'class') el.className = v;
    else if (k === 'style' && typeof v === 'object') Object.assign(el.style, v);
    else if (k.startsWith('on') && typeof v === 'function') el.addEventListener(k.slice(2).toLowerCase(), v);
    else if (k === 'dataset') Object.assign(el.dataset, v);
    else if (k in el && typeof v !== 'string') el[k] = v;
    else el.setAttribute(k, v === true ? '' : v);
  }
  append(el, children);
  return el;
}

function append(el, children) {
  for (const c of children.flat(Infinity)) {
    if (c === null || c === undefined || c === false) continue;
    el.append(c instanceof Node ? c : document.createTextNode(String(c)));
  }
}

export function clear(el, ...children) {
  el.replaceChildren();
  append(el, children);
  return el;
}

// Inline SVG icons (Lucide-style, 24px grid).
const ICONS = {
  file: '<path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><path d="M14 2v6h6"/>',
  folder: '<path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/>',
  'folder-open': '<path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v1H7.5a2 2 0 0 0-1.9 1.4L3 19z"/><path d="M3 19l2.6-7.6A2 2 0 0 1 7.5 10H22l-2.7 7.6a2 2 0 0 1-1.9 1.4H3"/>',
  'file-plus': '<path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><path d="M14 2v6h6M12 12v6M9 15h6"/>',
  'folder-plus': '<path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/><path d="M12 10v6M9 13h6"/>',
  upload: '<path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4M17 8l-5-5-5 5M12 3v12"/>',
  download: '<path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4M7 10l5 5 5-5M12 15V3"/>',
  trash: '<path d="M3 6h18M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6"/>',
  edit: '<path d="M12 20h9M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4z"/>',
  star: '<path d="M12 2l3.1 6.3 6.9 1-5 4.9 1.2 6.8L12 17.8 5.8 21l1.2-6.8-5-4.9 6.9-1z"/>',
  play: '<path d="M6 4l14 8-14 8z"/>',
  refresh: '<path d="M21 12a9 9 0 1 1-3-6.7L21 8M21 3v5h-5"/>',
  share: '<circle cx="18" cy="5" r="3"/><circle cx="6" cy="12" r="3"/><circle cx="18" cy="19" r="3"/><path d="M8.6 13.5l6.8 4M15.4 6.5l-6.8 4"/>',
  users: '<path d="M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M23 21v-2a4 4 0 0 0-3-3.9M16 3.1a4 4 0 0 1 0 7.8"/>',
  chat: '<path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"/>',
  back: '<path d="M15 18l-6-6 6-6"/>',
  chevron: '<path d="M9 18l6-6-6-6"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  x: '<path d="M18 6L6 18M6 6l12 12"/>',
  link: '<path d="M10 13a5 5 0 0 0 7.5.5l3-3a5 5 0 0 0-7-7l-1.7 1.7"/><path d="M14 11a5 5 0 0 0-7.5-.5l-3 3a5 5 0 0 0 7 7l1.7-1.7"/>',
  copy: '<rect x="9" y="9" width="13" height="13" rx="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/>',
  bold: '<path d="M6 4h8a4 4 0 0 1 0 8H6zM6 12h9a4 4 0 0 1 0 8H6z"/>',
  italic: '<path d="M19 4h-9M14 20H5M15 4L9 20"/>',
  underline: '<path d="M6 4v6a6 6 0 0 0 12 0V4M4 20h16"/>',
  strike: '<path d="M16 5.5A4.5 4.5 0 0 0 12 4c-2.5 0-4.5 1.4-4.5 3.5 0 1.5 1 2.4 2.5 3M4 12h16M8 18.5A5 5 0 0 0 12 20c2.8 0 5-1.5 5-3.8 0-1-.4-1.8-1-2.4"/>',
  highlighter: '<path d="M9 11l-6 6v3h9l3-3M22 12l-4.6 4.6a2 2 0 0 1-2.8 0l-5.2-5.2a2 2 0 0 1 0-2.8L14 4"/>',
  'rotate-left': '<path d="M3 2v6h6"/><path d="M3.5 13a9 9 0 1 0 2.2-8.4L3 8"/>',
  'rotate-right': '<path d="M21 2v6h-6"/><path d="M20.5 13a9 9 0 1 1-2.2-8.4L21 8"/>',
  'flip-h': '<path d="M12 3v18M8 7l-5 5 5 5V7zM16 7l5 5-5 5V7z"/>',
  crop: '<path d="M6 2v14a2 2 0 0 0 2 2h14M18 22V8a2 2 0 0 0-2-2H2"/>',
  frame: '<rect x="3" y="3" width="18" height="18" rx="1"/><rect x="7" y="7" width="10" height="10"/>',
  'align-left': '<path d="M3 6h18M3 12h12M3 18h16"/>',
  'align-center': '<path d="M3 6h18M6 12h12M4 18h16"/>',
  'align-right': '<path d="M3 6h18M9 12h12M5 18h16"/>',
  heading: '<path d="M6 4v16M18 4v16M6 12h12"/>',
  list: '<path d="M8 6h13M8 12h13M8 18h13M3 6h.01M3 12h.01M3 18h.01"/>',
  'list-ordered': '<path d="M10 6h11M10 12h11M10 18h11M4 6h1v4M4 10h2M6 18H4c0-1 2-2 2-3s-1-1.5-2-1"/>',
  sigma: '<path d="M18 7V4H6l6 8-6 8h12v-3"/>',
  dollar: '<path d="M4 17l4-10 4 10M5.5 13h5M15 7v10M15 12h5"/>',
  image: '<rect x="3" y="3" width="18" height="18" rx="2"/><circle cx="8.5" cy="8.5" r="1.5"/><path d="M21 15l-5-5L5 21"/>',
  table: '<rect x="3" y="3" width="18" height="18" rx="2"/><path d="M3 9h18M3 15h18M9 3v18M15 3v18"/>',
  quote: '<path d="M3 21c3 0 7-1 7-8V5H3v8h4M14 21c3 0 7-1 7-8V5h-7v8h4"/>',
  hash: '<path d="M4 9h16M4 15h16M10 3L8 21M16 3l-2 18"/>',
  info: '<circle cx="12" cy="12" r="10"/><path d="M12 16v-4M12 8h.01"/>',
  settings: '<circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z"/>',
  'zoom-in': '<circle cx="11" cy="11" r="7"/><path d="M21 21l-4.3-4.3M11 8v6M8 11h6"/>',
  'zoom-out': '<circle cx="11" cy="11" r="7"/><path d="M21 21l-4.3-4.3M8 11h6"/>',
  alert: '<circle cx="12" cy="12" r="10"/><path d="M12 8v4M12 16h.01"/>',
  log: '<path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><path d="M14 2v6h6M16 13H8M16 17H8M10 9H8"/>',
  logout: '<path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4M16 17l5-5-5-5M21 12H9"/>',
  shield: '<path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/>',
  more: '<circle cx="12" cy="12" r="1"/><circle cx="19" cy="12" r="1"/><circle cx="5" cy="12" r="1"/>',
  layout: '<rect x="3" y="3" width="18" height="18" rx="2"/><path d="M12 3v18"/>',
  search: '<circle cx="11" cy="11" r="7"/><path d="M21 21l-4.3-4.3"/>',
  replace: '<path d="M4 7h11M11 3l4 4-4 4M20 17H9M13 13l-4 4 4 4"/>',
  check: '<path d="M5 12.5l4.5 4.5L19 7"/>',
  'chevron-down': '<path d="M6 9l6 6 6-6"/>',
  comment: '<path d="M21 12a8 8 0 0 1-11.6 7.1L4 20l1-4.6A8 8 0 1 1 21 12z"/><path d="M8.5 10.5h7M8.5 14h4.5"/>',
  suggest: '<path d="M12 20h9M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4z"/><path d="M3 4h5M5.5 1.5v5"/>',
  keyboard: '<rect x="2.5" y="6" width="19" height="12" rx="2"/><path d="M6 10h.01M9.5 10h.01M13 10h.01M16.5 10h.01M7 14h10"/>',
  palette: '<path d="M12 3a9 9 0 1 0 0 18c1.1 0 1.6-.8 1.3-1.7-.4-1 .3-2.3 1.5-2.3H17a4 4 0 0 0 4-4c0-5-4-10-9-10z"/><circle cx="7.5" cy="11" r="1.2"/><circle cx="10" cy="7" r="1.2"/><circle cx="15" cy="7.5" r="1.2"/>',
  sparkle: '<path d="M12 3l1.8 5.2L19 10l-5.2 1.8L12 17l-1.8-5.2L5 10l5.2-1.8zM19 16l.8 2.2L22 19l-2.2.8L19 22l-.8-2.2L16 19l2.2-.8z"/>',
  bookmark: '<path d="M6 3h12v18l-6-4-6 4z"/>',
  dot: '<circle cx="12" cy="12" r="3"/>',
  note: '<path d="M5 3h10l4 4v14H5z"/><path d="M15 3v4h4M8 12h8M8 16h5"/>',
  code: '<path d="M8 7l-5 5 5 5M16 7l5 5-5 5"/>',
  minus: '<path d="M5 12h14"/>',
  'chevron-left': '<path d="M15 6l-6 6 6 6"/>',
  'chevron-right': '<path d="M9 6l6 6-6 6"/>',
  pause: '<path d="M8 5v14M16 5v14"/>',
  presenter: '<rect x="3" y="4" width="18" height="12" rx="1"/><path d="M12 16v4M8 20h8"/>',
  'layout-title': '<rect x="2.5" y="5" width="19" height="14" rx="1.5"/><path d="M7 11h10M9 14h6"/>',
  'layout-section': '<rect x="2.5" y="5" width="19" height="14" rx="1.5"/><path d="M6 12h12" stroke-width="3"/>',
  'layout-bullets': '<rect x="2.5" y="5" width="19" height="14" rx="1.5"/><path d="M6 8.5h12M7 12h.01M10 12h7M7 15h.01M10 15h7"/>',
  'layout-columns': '<rect x="2.5" y="5" width="19" height="14" rx="1.5"/><path d="M6 8.5h12M12 11v6M6 12h4M6 15h4M14 12h4M14 15h4"/>',
  'layout-image-text': '<rect x="2.5" y="5" width="19" height="14" rx="1.5"/><path d="M6 8.5h12"/><rect x="5.5" y="11" width="6" height="5"/><path d="M14 12h4M14 15h4"/>',
  'layout-image': '<rect x="2.5" y="5" width="19" height="14" rx="1.5"/><path d="M5 17l5-5 3 3 2-2 4 4"/><circle cx="15.5" cy="9" r="1.2"/>',
  'layout-table': '<rect x="2.5" y="5" width="19" height="14" rx="1.5"/><path d="M6 8.5h12M6 11h12v5H6zM6 13.5h12M10 11v5M14 11v5"/>',
  'layout-equation': '<rect x="2.5" y="5" width="19" height="14" rx="1.5"/><path d="M6 8.5h12M8 12h2M9 11v2M12 12h4M8 15.5h8"/>',
  'layout-quote': '<rect x="2.5" y="5" width="19" height="14" rx="1.5"/><path d="M7 10v3h2.5v-3zM12 10v3h2.5v-3M10 16h7"/>',
  'layout-blank': '<rect x="2.5" y="5" width="19" height="14" rx="1.5"/>',
  eye: '<path d="M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/>',
  history: '<path d="M3 12a9 9 0 1 0 3-6.7L3 8"/><path d="M3 3v5h5M12 7v5l3 2"/>',
  wand: '<path d="M15 4V2M15 16v-2M8 9h2M20 9h2M17.8 11.8l1.4 1.4M17.8 6.2l1.4-1.4M12.2 6.2l-1.4-1.4M3 21l9-9"/>',
  spell: '<path d="M3 15l4-10 4 10M4.5 11h5M14 9h3.5a2 2 0 0 1 0 4H14V5h3a2 2 0 0 1 0 4M13 19l3 2 5-6"/>',
  target: '<circle cx="12" cy="12" r="9"/><circle cx="12" cy="12" r="4"/><path d="M12 1v4M12 19v4M1 12h4M19 12h4"/>',
  scissors: '<circle cx="6" cy="6" r="3"/><circle cx="6" cy="18" r="3"/><path d="M20 4L8.1 15.9M14.5 14.5L20 20M8.1 8.1L12 12"/>',
  'fold-all': '<path d="M7 20l5-5 5 5M7 4l5 5 5-5"/>',
  'unfold-all': '<path d="M7 15l5 5 5-5M7 9l5-5 5 5"/>',
  'arrow-up': '<path d="M12 19V5M5 12l7-7 7 7"/>',
  'arrow-down': '<path d="M12 5v14M19 12l-7 7-7-7"/>',
  'text-smaller': '<path d="M3 18l5-12 5 12M4.7 14h6.6M16 12h6"/>',
  'text-larger': '<path d="M3 18l5-12 5 12M4.7 14h6.6M16 12h6M19 9v6"/>',
};

export function icon(name, size = 16) {
  const span = document.createElement('span');
  span.className = 'icon';
  span.innerHTML = `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICONS[name] || ''}</svg>`;
  return span;
}

export function avatar(user, size = 26) {
  const initials = (user.name || '?').split(/\s+/).map((s) => s[0]).slice(0, 2).join('').toUpperCase();
  return h('span', {
    class: 'avatar', title: user.name,
    style: { background: user.color, width: `${size}px`, height: `${size}px`, fontSize: `${Math.round(size * 0.42)}px` },
  }, initials);
}

// ---------------------------------------------------------------- toasts

let toastHost;
export function toast(message, kind = 'info', ms = 3500) {
  if (!toastHost) toastHost = document.body.appendChild(h('div', { class: 'toasts', role: 'status', 'aria-live': 'polite' }));
  const t = h('div', { class: `toast toast-${kind}` }, message);
  toastHost.append(t);
  setTimeout(() => { t.classList.add('leaving'); setTimeout(() => t.remove(), 250); }, ms);
}

// ---------------------------------------------------------------- dialogs

/**
 * Open a modal. `build(close)` returns the body content. Resolves with whatever is passed to close().
 */
export function modal(title, build, { wide = false, size = '' } = {}) {
  return new Promise((resolve) => {
    const prevFocus = document.activeElement;
    const close = (value) => {
      overlay.remove();
      document.removeEventListener('keydown', onKey);
      prevFocus?.focus?.();
      resolve(value);
    };
    // Only the top-most dialog reacts to Esc (dialogs can open on top of each other).
    const onKey = (e) => { if (e.key === 'Escape' && [...document.querySelectorAll('.overlay')].pop() === overlay) { e.stopPropagation(); close(undefined); } };
    const box = h('div', { class: `modal ${wide ? 'modal-wide' : ''} ${size ? `modal-${size}` : ''}`, role: 'dialog', 'aria-modal': 'true', 'aria-label': title },
      h('div', { class: 'modal-head' },
        h('h2', {}, title),
        h('button', { class: 'icon-btn', 'aria-label': 'Close', onclick: () => close(undefined) }, icon('x'))),
      h('div', { class: 'modal-body' }, build(close)));
    const overlay = h('div', { class: 'overlay', onmousedown: (e) => { if (e.target === overlay && !size) close(undefined); } }, box);
    document.body.append(overlay);
    document.addEventListener('keydown', onKey);
    setTimeout(() => (box.querySelector('[autofocus]') || box.querySelector('input, select, button.primary'))?.focus(), 0);
  });
}

export function promptDialog(title, { label = '', value = '', placeholder = '', okLabel = 'OK', hint = '' } = {}) {
  return modal(title, (close) => {
    const input = h('input', { type: 'text', value, placeholder, autofocus: true });
    setTimeout(() => {
      input.focus();
      const dot = value.lastIndexOf('.');
      input.setSelectionRange(0, dot > 0 && !value.endsWith('/') ? dot : value.length);
    }, 0);
    return h('form', { class: 'stack', onsubmit: (e) => { e.preventDefault(); close(input.value.trim() || undefined); } },
      label && h('label', {}, label, input), !label && input,
      hint && h('p', { class: 'muted small' }, hint),
      h('div', { class: 'row end' },
        h('button', { type: 'button', class: 'btn', onclick: () => close(undefined) }, 'Cancel'),
        h('button', { type: 'submit', class: 'btn primary' }, okLabel)));
  });
}

export function confirmDialog(title, message, { okLabel = 'Confirm', danger = false } = {}) {
  return modal(title, (close) => h('div', { class: 'stack' },
    h('p', {}, message),
    h('div', { class: 'row end' },
      h('button', { class: 'btn', onclick: () => close(false) }, 'Cancel'),
      h('button', { class: `btn ${danger ? 'danger' : 'primary'}`, autofocus: true, onclick: () => close(true) }, okLabel)))).then(Boolean);
}

/** Small dropdown menu anchored to a button. items: [{label, icon, onClick, danger, disabled}] or '-' */
export function menu(anchor, items, { className = '' } = {}) {
  document.querySelectorAll('.menu-pop').forEach((m) => m.remove());
  const r = anchor.getBoundingClientRect();
  const pop = h('div', { class: `menu-pop ${className}`, role: 'menu' },
    items.filter(Boolean).map((it) => {
      if (it === '-') return h('div', { class: 'menu-sep' });
      if (it.header) return h('div', { class: 'menu-header' }, it.note && h('span', { class: 'menu-note' }, it.note), it.header);
      return h('button', {
        class: `menu-item ${it.danger ? 'danger' : ''} ${it.strong ? 'strong' : ''} ${it.checked ? 'checked' : ''}`,
        role: it.checked === undefined ? 'menuitem' : 'menuitemradio', 'aria-checked': it.checked === undefined ? null : String(!!it.checked),
        disabled: it.disabled, title: it.title || null, style: it.style || null,
        onclick: () => { pop.remove(); it.onClick(); },
      }, it.icon && icon(it.icon, 14), it.label, it.hint && h('span', { class: 'menu-hint' }, it.hint));
    }));
  document.body.append(pop);
  // Fit in the larger of the spaces below and above the button; scroll inside if needed.
  const below = window.innerHeight - r.bottom - 12;
  const above = r.top - 12;
  const downward = pop.offsetHeight <= below || below >= above;
  Object.assign(pop.style, { maxHeight: `${Math.max(140, downward ? below : above)}px`, overflowY: 'auto' });
  const left = Math.min(r.left, window.innerWidth - pop.offsetWidth - 8);
  const top = downward ? r.bottom + 4 : r.top - pop.offsetHeight - 4;
  Object.assign(pop.style, { left: `${Math.max(8, left)}px`, top: `${Math.max(8, top)}px` });
  const away = (e) => { if (!pop.contains(e.target)) { pop.remove(); document.removeEventListener('mousedown', away, true); } };
  setTimeout(() => document.addEventListener('mousedown', away, true), 0);
  (pop.querySelector('button.checked:not([disabled])') || pop.querySelector('button:not([disabled])'))?.focus();
  pop.addEventListener('keydown', (e) => {
    const btns = [...pop.querySelectorAll('button:not([disabled])')];
    const i = btns.indexOf(document.activeElement);
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); btns[(i + (e.key === 'ArrowDown' ? 1 : btns.length - 1)) % btns.length]?.focus(); }
    if (e.key === 'Escape') { e.preventDefault(); pop.remove(); anchor.focus?.(); }
  });
  return pop;
}

/** A positioned popover holding arbitrary content; closes on outside click or Escape. */
export function popover(anchor, content, { className = '' } = {}) {
  document.querySelectorAll('.menu-pop').forEach((m) => m.remove());
  const r = anchor.getBoundingClientRect();
  const pop = h('div', { class: `menu-pop ${className}`, role: 'dialog' }, content);
  document.body.append(pop);
  const left = Math.min(r.left, window.innerWidth - pop.offsetWidth - 8);
  const top = r.bottom + pop.offsetHeight + 4 > window.innerHeight ? r.top - pop.offsetHeight - 4 : r.bottom + 4;
  Object.assign(pop.style, { left: `${Math.max(8, left)}px`, top: `${Math.max(8, top)}px` });
  const close = () => { pop.remove(); document.removeEventListener('mousedown', away, true); };
  const away = (e) => { if (!pop.contains(e.target) && !anchor.contains(e.target)) close(); };
  setTimeout(() => document.addEventListener('mousedown', away, true), 0);
  pop.addEventListener('keydown', (e) => { if (e.key === 'Escape') { e.preventDefault(); close(); anchor.focus?.(); } });
  pop.querySelector('button, input')?.focus();
  return { el: pop, close };
}

export function timeAgo(ts) {
  const s = Math.round((Date.now() - ts) / 1000);
  if (s < 45) return 'just now';
  const m = Math.round(s / 60);
  if (m < 60) return `${m} min ago`;
  const hrs = Math.round(m / 60);
  if (hrs < 24) return `${hrs} h ago`;
  const d = Math.round(hrs / 24);
  if (d < 7) return `${d} d ago`;
  return new Date(ts).toLocaleDateString();
}

export const ROLE_LABELS = {
  owner: 'Owner', editor: 'Can edit', reviewer: 'Can review', viewer: 'Can view',
};
