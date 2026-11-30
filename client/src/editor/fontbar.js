// Word-style font controls: font, size, underline, strikethrough, text colour and highlight.
// With text selected they style the selection; with nothing selected, font and size change the
// whole document (RooTeX edits the main file's preamble), and the others start styled text.
import { h, icon, menu, popover, toast, confirmDialog } from '../dom.js';
import { api } from '../api.js';

const SIZES = [ // LaTeX size commands and their size in points for 10/11/12pt documents
  ['tiny', 'Tiny', [5, 6, 6]], ['scriptsize', 'Script', [7, 8, 8]], ['footnotesize', 'Footnote', [8, 9, 10]],
  ['small', 'Small', [9, 10, 10.95]], ['normalsize', 'Normal', [10, 10.95, 12]], ['large', 'Large', [12, 12, 14.4]],
  ['Large', 'Larger', [14.4, 14.4, 17.28]], ['LARGE', 'Even larger', [17.28, 17.28, 20.74]],
  ['huge', 'Huge', [20.74, 20.74, 24.88]], ['Huge', 'Largest', [24.88, 24.88, 24.88]],
];
const TEXT_COLORS = [
  // Word's palette: a row of standard colours, then darker and lighter shades
  ['C00000', 'Dark red'], ['FF0000', 'Red'], ['FFC000', 'Orange'], ['FFFF00', 'Yellow'], ['92D050', 'Light green'],
  ['00B050', 'Green'], ['00B0F0', 'Light blue'], ['0070C0', 'Blue'], ['002060', 'Dark blue'], ['7030A0', 'Purple'],
  ['000000', 'Black'], ['404040', 'Dark grey'], ['7F7F7F', 'Grey'], ['A6A6A6', 'Light grey'], ['1F3864', 'Navy'],
  ['833C0B', 'Brown'], ['385723', 'Forest green'], ['2E75B6', 'Steel blue'], ['BF8F00', 'Gold'], ['C55A11', 'Rust'],
];
const HIGHLIGHTS = [['yellow', 'Yellow', '#ffff00'], ['green!40', 'Green', '#99ff99'], ['cyan!40', 'Turquoise', '#99ffff'], ['magenta!35', 'Pink', '#ffa6ff'], ['orange!50', 'Orange', '#ffc080'], ['lightgray', 'Grey', '#bfbfbf']];

export function fontControls({ getEditor, projectId }) {
  let info = null;
  let lastColor = localStorage.getItem('rootex.lastColor') || 'C00000';
  let lastHighlight = localStorage.getItem('rootex.lastHighlight') || 'yellow';

  const fontBtn = h('button', { class: 'tool-btn font-pick', title: 'Font', 'aria-label': 'Font', 'aria-haspopup': 'menu' },
    h('span', { class: 'font-pick-name' }, 'Font'), icon('chevron', 10));
  const sizeBtn = h('button', { class: 'tool-btn size-pick', title: 'Font size', 'aria-label': 'Font size', 'aria-haspopup': 'menu' },
    h('span', { class: 'size-pick-name' }, '10'), icon('chevron', 10));

  async function load() {
    try { info = await api.get(`/api/projects/${projectId}/preamble`); } catch { info = null; }
    info?.fonts.forEach(fontFace); // start loading the previews before the menu opens
    draw();
    return info;
  }
  function baseIndex() { return { '11pt': 1, '12pt': 2 }[info?.size] ?? 0; }
  function currentFontName() {
    if (info?.font) return info.font.name;
    return info?.standardClass === false ? 'Class font' : 'Computer Modern';
  }
  // Load each font's real file for the menu preview (once per page).
  const fontFace = (f) => {
    if (!f?.preview) return f?.css || 'serif';
    if (!document.getElementById(`rx-font-${f.id}`)) {
      document.head.append(h('style', { id: `rx-font-${f.id}` }, `@font-face{font-family:'rx-${f.id}';src:url('${f.preview}');font-display:swap}`));
    }
    return `'rx-${f.id}',${f.css}`;
  };
  function draw() {
    const name = fontBtn.querySelector('.font-pick-name');
    name.textContent = currentFontName();
    const f = info?.fonts.find((x) => x.id === info.font?.id);
    name.style.fontFamily = f ? fontFace(f) : fontFace(info?.fonts.find((x) => x.id === 'lmodern'));
    sizeBtn.querySelector('.size-pick-name').textContent = info?.size ? info.size.replace('pt', '') : info?.standardClass === false ? '—' : '10';
  }

  async function ensure(packages) {
    try {
      const r = await api.post(`/api/projects/${projectId}/preamble`, { packages });
      if (r.changed) toast(`Added ${packages.map((p) => p.name).join(' and ')} to ${r.main}`, 'success');
    } catch (err) { toast(err.message, 'error'); }
  }
  async function setDocument(change, label) {
    if (info && !info.standardClass && !(await confirmDialog(
      'Change the document font?',
      `This document uses the “${info.cls}” class, which usually sets the fonts a journal requires. Change it anyway?`, { okLabel: 'Change' }))) return;
    try {
      info = { ...info, ...(await api.post(`/api/projects/${projectId}/preamble`, change)) };
      draw();
      toast(label, 'success');
    } catch (err) { toast(err.message, 'error'); }
  }
  // Wrap the selection; a selection spanning paragraphs needs \par to keep its line spacing.
  function wrapSelection(ed, before, after, placeholder) {
    const sel = ed.selectedText();
    ed.wrap(before, /\n\s*\n/.test(sel) ? `\\par${after}` : after, placeholder);
  }

  fontBtn.addEventListener('click', async () => {
    const ed = getEditor();
    if (!ed) return;
    await load();
    if (!info) return toast('Could not read the document preamble.', 'error');
    const selection = ed.hasSelection();
    const items = [{ header: selection ? 'Font of the selected text' : `Font of the whole document (in ${info.main})` }];
    if (!selection) items.push({ label: info.standardClass ? 'Computer Modern (LaTeX default)' : 'Font set by the document class', checked: !info.font, style: { fontFamily: fontFace(info.fonts.find((x) => x.id === 'lmodern')) }, onClick: () => setDocument({ font: 'default' }, 'Font reset to the default') });
    for (const [kind, title] of [['serif', 'Serif'], ['sans', 'Sans serif'], ['mono', 'Monospaced']]) {
      items.push('-', { header: title });
      for (const f of info.fonts.filter((x) => x.kind === kind)) {
        items.push({
          label: f.name, checked: !selection && info.font?.id === f.id, disabled: !f.available,
          title: f.available ? '' : `Not installed on this server (needs ${f.needs})`, hint: f.available ? '' : 'not installed',
          style: { fontFamily: fontFace(f), fontSize: '15px' },
          onClick: () => {
            if (selection) {
              wrapSelection(ed, `{\\fontfamily{${f.family}}\\selectfont `, '}', 'text');
              ensure([{ name: 'fontenc', options: 'T1' }]);
            } else setDocument({ font: f.id }, `Document font: ${f.name}`);
          },
        });
      }
    }
    menu(fontBtn, items, { className: 'font-menu' });
  });

  sizeBtn.addEventListener('click', async () => {
    const ed = getEditor();
    if (!ed) return;
    await load();
    const selection = ed.hasSelection();
    if (selection) {
      const b = baseIndex();
      menu(sizeBtn, [{ header: 'Size of the selected text' }, ...SIZES.map(([cmd, label, pts]) => ({
        label: `${label}`, hint: info?.standardClass === false ? `\\${cmd}` : `${pts[b]} pt`,
        style: { fontSize: `${Math.min(22, Math.max(10, pts[b] * 1.15))}px` },
        onClick: () => wrapSelection(ed, `{\\${cmd} `, '}', 'text'),
      }))], { className: 'size-menu' });
    } else {
      menu(sizeBtn, [{ header: `Base size of the whole document (in ${info?.main || 'the main file'})` },
        ...['10pt', '11pt', '12pt'].map((s) => ({
          label: `${s.replace('pt', '')} pt`, checked: (info?.size || (info?.standardClass ? '10pt' : null)) === s,
          onClick: () => setDocument({ size: s }, `Document size: ${s.replace('pt', ' pt')}`),
        })),
        { header: 'Select text first to make just that part bigger or smaller.', note: 'Tip' }]);
    }
  });

  const underlineBtn = h('button', {
    class: 'tool-btn', title: 'Underline', 'aria-label': 'Underline',
    onclick: () => { const ed = getEditor(); if (!ed) return; wrapSelection(ed, '\\uline{', '}', 'underlined text'); ensure([{ name: 'ulem', options: 'normalem' }]); },
  }, icon('underline', 15));
  const strikeBtn = h('button', {
    class: 'tool-btn', title: 'Strikethrough', 'aria-label': 'Strikethrough',
    onclick: () => { const ed = getEditor(); if (!ed) return; wrapSelection(ed, '\\sout{', '}', 'struck text'); ensure([{ name: 'ulem', options: 'normalem' }]); },
  }, icon('strike', 15));

  // Text colour: the button applies the last colour, the arrow opens the palette.
  const colorBar = h('span', { class: 'color-bar', style: { background: `#${lastColor}` } });
  const applyColor = (hex) => {
    const ed = getEditor();
    if (!ed) return;
    lastColor = hex.toUpperCase();
    localStorage.setItem('rootex.lastColor', lastColor);
    colorBar.style.background = `#${lastColor}`;
    wrapSelection(ed, `\\textcolor[HTML]{${lastColor}}{`, '}', 'coloured text');
    ensure([{ name: 'xcolor' }]);
  };
  const colorMain = h('button', { class: 'tool-btn split-main', title: 'Text colour', 'aria-label': 'Text colour', onclick: () => applyColor(lastColor) },
    h('span', { class: 'glyph-a' }, 'A', colorBar));
  const colorMore = h('button', { class: 'tool-btn split-arrow', title: 'More text colours', 'aria-label': 'More text colours', 'aria-haspopup': 'dialog' }, icon('chevron', 10));
  colorMore.addEventListener('click', () => {
    if (!getEditor()) return;
    const custom = h('input', { type: 'color', value: `#${lastColor}`, 'aria-label': 'Custom colour' });
    const pop = popover(colorMore, h('div', { class: 'swatch-pop' },
      h('div', { class: 'swatch-title' }, 'Text colour'),
      h('div', { class: 'swatches' }, TEXT_COLORS.map(([hex, name]) => h('button', {
        class: `swatch ${hex === lastColor ? 'on' : ''}`, title: name, 'aria-label': name, style: { background: `#${hex}` },
        onclick: () => { pop.close(); applyColor(hex); },
      }))),
      h('label', { class: 'swatch-custom' }, custom, 'More colours…')));
    custom.addEventListener('change', () => { pop.close(); applyColor(custom.value.slice(1)); });
  });

  const hlBar = h('span', { class: 'color-bar' });
  const hlColor = () => HIGHLIGHTS.find((x) => x[0] === lastHighlight) || HIGHLIGHTS[0];
  hlBar.style.background = hlColor()[2];
  const applyHighlight = (name) => {
    const ed = getEditor();
    if (!ed) return;
    lastHighlight = name;
    localStorage.setItem('rootex.lastHighlight', name);
    hlBar.style.background = hlColor()[2];
    wrapSelection(ed, `{\\sethlcolor{${name}}\\hl{`, '}}', 'highlighted text');
    ensure([{ name: 'xcolor' }, { name: 'soul' }]);
  };
  const hlMain = h('button', { class: 'tool-btn split-main', title: 'Highlight', 'aria-label': 'Highlight', onclick: () => applyHighlight(lastHighlight) },
    h('span', { class: 'glyph-hl' }, icon('highlighter', 14), hlBar));
  const hlMore = h('button', { class: 'tool-btn split-arrow', title: 'Highlight colours', 'aria-label': 'Highlight colours', 'aria-haspopup': 'dialog' }, icon('chevron', 10));
  hlMore.addEventListener('click', () => {
    if (!getEditor()) return;
    const pop = popover(hlMore, h('div', { class: 'swatch-pop' },
      h('div', { class: 'swatch-title' }, 'Highlight'),
      h('div', { class: 'swatches' }, HIGHLIGHTS.map(([name, label, css]) => h('button', {
        class: `swatch ${name === lastHighlight ? 'on' : ''}`, title: label, 'aria-label': label, style: { background: css },
        onclick: () => { pop.close(); applyHighlight(name); },
      })))));
  });

  return {
    elements: [fontBtn, sizeBtn],
    styleElements: [underlineBtn, strikeBtn],
    colorElements: [h('span', { class: 'split-tool' }, colorMain, colorMore), h('span', { class: 'split-tool' }, hlMain, hlMore)],
    refresh: load,
  };
}
