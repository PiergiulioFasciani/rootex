// Visual table editor: a spreadsheet-like grid with rich-text cells that writes LaTeX.
import { h, clear, icon, modal, menu, toast, promptDialog } from '../dom.js';
import { api } from '../api.js';
import {
  STYLE_PRESETS, presetLines, newModel, modelToLatex, latexToModel, requiredPackages, findTableAt,
} from './table-latex.js';

const MAX_ROWS = 60;
const MAX_COLS = 20;
const SIZES = [['', 'Normal'], ['small', 'Small'], ['footnotesize', 'Footnote'], ['scriptsize', 'Tiny']];
const POSITIONS = [['ht', 'Here, or top of page'], ['h', 'Here'], ['t', 'Top of page'], ['b', 'Bottom of page'], ['p', 'Own page']];
const ALIGN_LABEL = { l: 'Left', c: 'Center', r: 'Right', p: 'Wrap' };

const escHtml = (t) => t.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

/**
 * Open the table editor on a CodeMirror view. If the cursor is inside an existing table it is
 * loaded for editing; otherwise a new table is inserted at the cursor.
 * ctx: { view, projectId, mainFile, currentPath }
 */
export function openTableEditor(ctx) {
  const { view } = ctx;
  const doc = view.state.doc.toString();
  const pos = view.state.selection.main.head;
  const existing = findTableAt(doc, pos);
  let model = newModel(3, 3);
  let warnings = [];
  if (existing) {
    const parsed = latexToModel(existing.text);
    if (parsed) ({ model, warnings } = parsed);
  }
  const editing = !!(existing && latexToModel(existing.text));

  return modal(editing ? 'Edit table' : 'Insert table', (close) => {
    let focusCell = null; // { r, c }
    const rowsInput = h('input', { type: 'number', min: 1, max: MAX_ROWS, value: model.cells.length, 'aria-label': 'Rows' });
    const colsInput = h('input', { type: 'number', min: 1, max: MAX_COLS, value: model.cols.length, 'aria-label': 'Columns' });
    const gridHost = h('div', { class: 'te-grid-wrap' });
    const styleBar = h('div', { class: 'te-seg', role: 'radiogroup', 'aria-label': 'Table style' });
    const vBar = h('div', { class: 'te-seg', role: 'radiogroup', 'aria-label': 'Vertical lines' });
    const code = h('pre', { class: 'te-code' });
    const pkgNote = h('div', { class: 'te-note', hidden: true });

    // ---------------------------------------------------------- structure helpers
    function resize(rows, cols) {
      rows = Math.max(1, Math.min(MAX_ROWS, rows | 0));
      cols = Math.max(1, Math.min(MAX_COLS, cols | 0));
      const oldRows = model.cells.length;
      const oldCols = model.cols.length;
      const fill = model.style === 'grid';
      model.cells = Array.from({ length: rows }, (_, r) => Array.from({ length: cols }, (_, c) => model.cells[r]?.[c] ?? ''));
      model.cols = Array.from({ length: cols }, (_, c) => model.cols[c] ?? { align: 'l', width: '4cm' });
      // Lines you set stay put; the bottom/right edge stays the edge; new boundaries follow the style.
      const oldH = model.hlines;
      const oldV = model.vlines;
      model.hlines = Array.from({ length: rows + 1 }, (_, i) => (i === rows ? oldH[oldRows] : i < oldRows ? oldH[i] : fill));
      model.vlines = Array.from({ length: cols + 1 }, (_, j) => (j === cols ? oldV[oldCols] : j < oldCols ? oldV[j] : fill));
      rowsInput.value = rows;
      colsInput.value = cols;
      render();
    }

    function insertRow(at) {
      model.cells.splice(at, 0, Array(model.cols.length).fill(''));
      model.hlines.splice(at, 0, model.style === 'grid');
      rowsInput.value = model.cells.length;
      render({ r: at, c: 0 });
    }
    function deleteRow(at) {
      if (model.cells.length <= 1) return;
      model.cells.splice(at, 1);
      model.hlines.splice(at === 0 ? 1 : at, 1);
      rowsInput.value = model.cells.length;
      render();
    }
    function insertCol(at) {
      model.cells.forEach((row) => row.splice(at, 0, ''));
      model.cols.splice(at, 0, { align: 'l', width: '4cm' });
      model.vlines.splice(at, 0, model.style === 'grid');
      colsInput.value = model.cols.length;
      render({ r: 0, c: at });
    }
    function deleteCol(at) {
      if (model.cols.length <= 1) return;
      model.cells.forEach((row) => row.splice(at, 1));
      model.cols.splice(at, 1);
      model.vlines.splice(at === 0 ? 1 : at, 1);
      colsInput.value = model.cols.length;
      render();
    }

    function applyStyle(style) {
      model.style = style;
      const p = presetLines(style, model.cells.length, model.cols.length, model.header);
      model.hlines = p.hlines;
      if (style === 'grid' || style === 'plain' || style === 'booktabs') model.vlines = p.vlines;
      render();
    }

    function setVertical(mode) {
      const n = model.cols.length;
      model.vlines = Array.from({ length: n + 1 }, (_, j) => (mode === 'all' ? true : mode === 'outer' ? j === 0 || j === n : mode === 'inner' ? j > 0 && j < n : false));
      render();
    }
    function verticalMode() {
      const v = model.vlines;
      const n = v.length - 1;
      if (v.every(Boolean)) return 'all';
      if (!v.some(Boolean)) return 'none';
      if (v[0] && v[n] && v.slice(1, n).every((x) => !x)) return 'outer';
      if (!v[0] && !v[n] && v.slice(1, n).every(Boolean)) return 'inner';
      return 'custom';
    }

    // ---------------------------------------------------------- rendering
    function seg(container, items, current, onPick) {
      clear(container, items.map(([value, label, title]) => h('button', {
        type: 'button', class: `te-seg-btn ${value === current ? 'on' : ''}`, role: 'radio', 'aria-checked': String(value === current), title: title || label,
        onclick: () => onPick(value),
      }, label)));
    }

    function render(focus = null) {
      seg(styleBar, Object.entries(STYLE_PRESETS).map(([k, v]) => [k, v.label, v.hint]), model.style, applyStyle);
      seg(vBar, [['none', 'None'], ['inner', 'Between'], ['outer', 'Box'], ['all', 'All']], verticalMode(), setVertical);

      const rows = model.cells.length;
      const cols = model.cols.length;
      const booktabs = model.style === 'booktabs';
      const table = h('table', { class: `te-grid ${booktabs ? 'booktabs' : ''}` });

      // Column header bar: alignment menus, vertical-line toggles at each boundary.
      const head = h('tr', { class: 'te-colbar' }, h('th', { class: 'te-corner' }));
      model.cols.forEach((col, c) => {
        const alignBtn = h('button', { type: 'button', class: 'te-col-btn', title: 'Column options' }, ALIGN_LABEL[col.align], col.align === 'p' ? ` ${col.width}` : '', icon('chevron', 10));
        alignBtn.addEventListener('click', () => menu(alignBtn, [
          ...['l', 'c', 'r'].map((a) => ({ label: `${col.align === a ? '✓ ' : ''}Align ${ALIGN_LABEL[a].toLowerCase()}`, onClick: () => { col.align = a; render(); } })),
          { label: `${col.align === 'p' ? '✓ ' : ''}Wrap long text…`, onClick: async () => {
            const w = await promptDialog('Column width', { label: 'Width of this column', value: col.width || '4cm', okLabel: 'Set width', hint: 'Text wraps onto several lines inside this width. Examples: 4cm, 3.5cm, 0.3\\textwidth' });
            if (w && /^[\d.]+\s*(cm|mm|in|pt|em|\\textwidth|\\linewidth)$/.test(w.trim())) { col.align = 'p'; col.width = w.trim(); render(); }
            else if (w) toast('Use a width like 4cm or 0.3\\textwidth', 'error');
          } },
          '-',
          { label: 'Insert column left', icon: 'plus', onClick: () => insertCol(c) },
          { label: 'Insert column right', icon: 'plus', onClick: () => insertCol(c + 1) },
          { label: 'Delete column', icon: 'trash', danger: true, disabled: cols <= 1, onClick: () => deleteCol(c) },
        ]));
        const th = h('th', {}, alignBtn,
          vToggle(c, 'left'),
          c === cols - 1 && vToggle(c + 1, 'right'));
        head.append(th);
      });
      table.append(head);

      for (let r = 0; r < rows; r++) {
        const handle = h('button', { type: 'button', class: 'te-row-btn', title: 'Row options', 'aria-label': `Row ${r + 1} options` }, String(r + 1));
        handle.addEventListener('click', () => menu(handle, [
          { label: 'Insert row above', icon: 'plus', onClick: () => insertRow(r) },
          { label: 'Insert row below', icon: 'plus', onClick: () => insertRow(r + 1) },
          { label: 'Delete row', icon: 'trash', danger: true, disabled: rows <= 1, onClick: () => deleteRow(r) },
        ]));
        const tr = h('tr', {}, h('th', { class: 'te-rowbar' }, handle, hToggle(r, 'top'), r === rows - 1 && hToggle(rows, 'bottom')));
        for (let c = 0; c < cols; c++) {
          const cls = [
            model.hlines[r] && (booktabs && r === 0 ? 'bt-top' : 'b-top'),
            r === rows - 1 && model.hlines[rows] && (booktabs ? 'bt-bottom' : 'b-bottom'),
            model.vlines[c] && 'b-left',
            c === cols - 1 && model.vlines[cols] && 'b-right',
            model.header && r === 0 && 'is-header',
            model.boldFirstCol && c === 0 && 'is-header',
            `al-${model.cols[c].align}`,
          ].filter(Boolean).join(' ');
          const td = h('td', { class: cls });
          const cell = h('div', { class: 'te-cell', contentEditable: 'true', spellcheck: true, 'aria-label': `Row ${r + 1}, column ${c + 1}`, dataset: { r: String(r), c: String(c) } });
          cell.innerHTML = model.cells[r][c];
          if (model.cols[c].align === 'p') cell.style.width = '12em';
          td.append(cell);
          tr.append(td);
        }
        table.append(tr);
      }
      clear(gridHost, table);
      updateCode();
      const f = focus || focusCell;
      if (f) {
        const el = gridHost.querySelector(`.te-cell[data-r="${Math.min(f.r, rows - 1)}"][data-c="${Math.min(f.c, cols - 1)}"]`);
        if (el) placeCaret(el);
      }
    }

    function vToggle(j, side) {
      return h('button', {
        type: 'button', class: `te-vline ${side} ${model.vlines[j] ? 'on' : ''}`,
        title: model.vlines[j] ? 'Remove vertical line' : 'Add vertical line', 'aria-label': 'Toggle vertical line', 'aria-pressed': String(!!model.vlines[j]),
        onclick: () => { model.vlines[j] = !model.vlines[j]; render(); },
      });
    }
    function hToggle(i, side) {
      return h('button', {
        type: 'button', class: `te-hline ${side} ${model.hlines[i] ? 'on' : ''}`,
        title: model.hlines[i] ? 'Remove horizontal line' : 'Add horizontal line', 'aria-label': 'Toggle horizontal line', 'aria-pressed': String(!!model.hlines[i]),
        onclick: () => { model.hlines[i] = !model.hlines[i]; render(); },
      });
    }

    function placeCaret(el) {
      el.focus();
      const range = document.createRange();
      range.selectNodeContents(el);
      range.collapse(false);
      const sel = getSelection();
      sel.removeAllRanges();
      sel.addRange(range);
    }

    let codeTimer;
    function updateCode() {
      clearTimeout(codeTimer);
      codeTimer = setTimeout(() => {
        code.textContent = modelToLatex(model);
        checkPackages();
      }, 60);
    }

    // ---------------------------------------------------------- packages
    let pkgState = null; // { missing: [], canAdd }
    async function checkPackages() {
      const pkgs = requiredPackages(model);
      if (!pkgs.length) { pkgNote.hidden = true; return; }
      try {
        const main = ctx.mainFile;
        const text = main === ctx.currentPath ? view.state.doc.toString()
          : await api.get(`/api/projects/${ctx.projectId}/file?path=${encodeURIComponent(main)}`);
        const missing = pkgs.filter((p) => !new RegExp(`\\\\usepackage(\\[[^\\]]*\\])?\\{[^}]*\\b${p}\\b[^}]*\\}`).test(text));
        pkgState = { missing, text };
        pkgNote.hidden = !missing.length;
        if (missing.length) {
          clear(pkgNote, icon('alert', 15),
            h('span', {}, 'This style needs ', h('code', {}, `\\usepackage{${missing.join(',')}}`), ` in ${main}. `),
            h('label', { class: 'te-check inline' }, h('input', { type: 'checkbox', checked: true, id: 'te-addpkg' }), 'Add it for me'));
        }
      } catch {
        pkgNote.hidden = true;
      }
    }

    async function addPackages() {
      if (!pkgState?.missing.length) return;
      const box = pkgNote.querySelector('#te-addpkg');
      if (box && !box.checked) return;
      const line = `\\usepackage{${pkgState.missing.join(',')}}`;
      if (ctx.mainFile === ctx.currentPath) {
        const text = view.state.doc.toString();
        const m = text.match(/\\documentclass(\[[^\]]*\])?\{[^}]*\}[^\n]*\n/);
        if (!m) return;
        view.dispatch({ changes: { from: m.index + m[0].length, insert: `${line}\n` }, userEvent: 'input.table' });
        return;
      }
      const text = pkgState.text;
      const m = text.match(/\\documentclass(\[[^\]]*\])?\{[^}]*\}[^\n]*\n/);
      if (!m) { toast(`Add ${line} to your main document`, 'error', 6000); return; }
      const next = text.slice(0, m.index + m[0].length) + `${line}\n` + text.slice(m.index + m[0].length);
      await api.upload(`/api/projects/${ctx.projectId}/file?path=${encodeURIComponent(ctx.mainFile)}`, new Blob([next], { type: 'text/plain' }));
      toast(`Added ${line} to ${ctx.mainFile}`, 'success');
    }

    // ---------------------------------------------------------- cell editing
    gridHost.addEventListener('focusin', (e) => {
      const cell = e.target.closest('.te-cell');
      if (cell) focusCell = { r: Number(cell.dataset.r), c: Number(cell.dataset.c) };
    });
    gridHost.addEventListener('input', (e) => {
      const cell = e.target.closest('.te-cell');
      if (!cell) return;
      model.cells[cell.dataset.r][cell.dataset.c] = cell.innerHTML === '<br>' ? '' : cell.innerHTML;
      updateCode();
    });
    gridHost.addEventListener('keydown', (e) => {
      const cell = e.target.closest('.te-cell');
      if (!cell) return;
      const r = Number(cell.dataset.r);
      const c = Number(cell.dataset.c);
      const rows = model.cells.length;
      const cols = model.cols.length;
      const go = (rr, cc) => {
        const el = gridHost.querySelector(`.te-cell[data-r="${rr}"][data-c="${cc}"]`);
        if (el) { e.preventDefault(); placeCaret(el); }
      };
      if (e.key === 'Tab') {
        e.preventDefault();
        if (e.shiftKey) { if (c > 0) go(r, c - 1); else if (r > 0) go(r - 1, cols - 1); }
        else if (c < cols - 1) go(r, c + 1);
        else if (r < rows - 1) go(r + 1, 0);
        else if (rows < MAX_ROWS) { focusCell = { r: r + 1, c: 0 }; insertRow(rows); }
      } else if (e.key === 'Enter' && !e.shiftKey) {
        e.preventDefault();
        if (r < rows - 1) go(r + 1, c);
        else if (rows < MAX_ROWS) { insertRow(rows); go(r + 1, c); }
      } else if ((e.ctrlKey || e.metaKey) && ['b', 'i', 'u'].includes(e.key.toLowerCase())) {
        e.preventDefault();
        document.execCommand({ b: 'bold', i: 'italic', u: 'underline' }[e.key.toLowerCase()]);
      } else if (e.key === 'ArrowUp' && r > 0 && atEdge(cell, 'start')) go(r - 1, c);
      else if (e.key === 'ArrowDown' && r < rows - 1 && atEdge(cell, 'end')) go(r + 1, c);
    });

    function atEdge(cell, which) {
      const sel = getSelection();
      if (!sel.rangeCount) return true;
      const range = sel.getRangeAt(0);
      const probe = document.createRange();
      probe.selectNodeContents(cell);
      if (which === 'start') probe.setEnd(range.startContainer, range.startOffset);
      else probe.setStart(range.endContainer, range.endOffset);
      return probe.toString().length === 0 || !probe.toString().includes('\n');
    }

    // Paste: plain text only; tab/newline-separated data (from Excel, Sheets, Numbers) fills the grid.
    gridHost.addEventListener('paste', (e) => {
      const cell = e.target.closest('.te-cell');
      if (!cell) return;
      e.preventDefault();
      const text = (e.clipboardData.getData('text/plain') || '').replace(/\r/g, '').replace(/\n$/, '');
      if (!/[\t\n]/.test(text)) { document.execCommand('insertText', false, text); return; }
      const grid = text.split('\n').map((line) => line.split('\t'));
      const r0 = Number(cell.dataset.r);
      const c0 = Number(cell.dataset.c);
      const needRows = Math.min(MAX_ROWS, Math.max(model.cells.length, r0 + grid.length));
      const needCols = Math.min(MAX_COLS, Math.max(model.cols.length, c0 + Math.max(...grid.map((g) => g.length))));
      if (needRows !== model.cells.length || needCols !== model.cols.length) resize(needRows, needCols);
      grid.forEach((line, i) => line.forEach((val, j) => {
        if (model.cells[r0 + i] && c0 + j < model.cols.length) model.cells[r0 + i][c0 + j] = escHtml(val.trim());
      }));
      render({ r: r0, c: c0 });
      toast(`Pasted ${grid.length} × ${Math.max(...grid.map((g) => g.length))} cells`, 'success');
    });

    // ---------------------------------------------------------- formatting toolbar
    const fmt = (name, title, run) => h('button', {
      type: 'button', class: 'tool-btn', title, 'aria-label': title,
      onmousedown: (e) => e.preventDefault(), // keep the caret in the cell
      onclick: run,
    }, typeof name === 'string' ? icon(name, 15) : name);
    const wrapMath = () => {
      const sel = getSelection();
      const text = sel.toString();
      document.execCommand('insertText', false, `$${text || 'x'}$`);
    };
    const formatBar = h('div', { class: 'format-toolbar te-format', role: 'toolbar', 'aria-label': 'Cell formatting' },
      fmt('bold', 'Bold (Ctrl+B)', () => document.execCommand('bold')),
      fmt('italic', 'Italic (Ctrl+I)', () => document.execCommand('italic')),
      fmt(h('span', { style: { textDecoration: 'underline', fontWeight: '600' } }, 'U'), 'Underline (Ctrl+U)', () => document.execCommand('underline')),
      h('span', { class: 'tool-sep' }),
      fmt('sigma', 'Maths: wraps the selection in $…$', wrapMath),
      fmt('x', 'Clear formatting', () => document.execCommand('removeFormat')));

    // ---------------------------------------------------------- options
    const opt = (label, key, extra = {}) => {
      const input = h('input', { type: 'checkbox', checked: !!model[key] });
      input.addEventListener('change', () => {
        model[key] = input.checked;
        if (key === 'header' && (model.style === 'booktabs' || model.style === 'simple')) model.hlines[1] = model.cells.length > 1 && input.checked;
        extra.onChange?.();
        render();
      });
      return h('label', { class: 'te-check' }, input, label);
    };
    const select = (options, key) => {
      const s = h('select', {}, options.map(([v, l]) => h('option', { value: v }, l)));
      s.value = model[key];
      s.addEventListener('change', () => { model[key] = s.value; updateCode(); });
      return s;
    };
    const captionInput = h('input', { type: 'text', value: model.caption, placeholder: 'e.g. Summary statistics' });
    captionInput.addEventListener('input', () => {
      model.caption = captionInput.value;
      if (!labelTouched) {
        const slug = captionInput.value.toLowerCase().normalize('NFKD').replace(/[^\w\s-]/g, '').trim().split(/\s+/).slice(0, 3).join('-');
        model.label = slug ? `tab:${slug}` : '';
        labelInput.value = model.label;
      }
      updateCode();
    });
    let labelTouched = !!model.label;
    const labelInput = h('input', { type: 'text', value: model.label, placeholder: 'tab:summary' });
    labelInput.addEventListener('input', () => { labelTouched = true; model.label = labelInput.value.replace(/\s+/g, '-'); updateCode(); });
    const capPos = h('select', {}, h('option', { value: 'above' }, 'Caption above'), h('option', { value: 'below' }, 'Caption below'));
    capPos.value = model.captionAbove ? 'above' : 'below';
    capPos.addEventListener('change', () => { model.captionAbove = capPos.value === 'above'; updateCode(); });
    const floatFields = h('div', { class: 'te-float-fields', hidden: !model.float },
      h('label', {}, 'Caption', captionInput),
      h('label', {}, 'Label (for \\ref)', labelInput),
      h('label', {}, 'Placement', select(POSITIONS, 'position')),
      h('label', {}, 'Caption position', capPos));

    rowsInput.addEventListener('change', () => resize(Number(rowsInput.value), model.cols.length));
    colsInput.addEventListener('change', () => resize(model.cells.length, Number(colsInput.value)));

    const showCode = h('details', { class: 'te-details' }, h('summary', {}, 'Show the LaTeX'), code);

    const submit = async () => {
      const latex = modelToLatex(model);
      const line = view.state.doc.lineAt(existing ? existing.from : view.state.selection.main.from);
      const indent = line.text.match(/^\s*/)[0];
      const text = latex.split('\n').map((l, i) => (i ? indent + l : l)).join('\n');
      if (existing && editing) {
        view.dispatch({ changes: { from: existing.from, to: existing.to, insert: text }, userEvent: 'input.table', scrollIntoView: true });
      } else {
        const { from, to } = view.state.selection.main;
        const lineAt = view.state.doc.lineAt(from);
        const before = lineAt.text.slice(0, from - lineAt.from).trim() ? '\n' + indent : '';
        view.dispatch({ changes: { from, to, insert: `${before}${text}\n` }, selection: { anchor: from + before.length + text.length + 1 }, userEvent: 'input.table', scrollIntoView: true });
      }
      try { await addPackages(); } catch (err) { toast(err.message, 'error'); }
      close(true);
      view.focus();
    };

    render();
    setTimeout(() => {
      const first = gridHost.querySelector('.te-cell');
      if (first) placeCaret(first);
    }, 30);

    return h('div', { class: 'te' },
      warnings.map((w) => h('div', { class: 'te-note' }, icon('alert', 15), h('span', {}, w))),
      h('div', { class: 'te-controls' },
        h('div', { class: 'te-size' }, h('label', {}, 'Rows', rowsInput), h('span', { class: 'te-times' }, '×'), h('label', {}, 'Columns', colsInput)),
        h('div', { class: 'te-group' }, h('span', { class: 'te-label' }, 'Style'), styleBar),
        h('div', { class: 'te-group' }, h('span', { class: 'te-label' }, 'Vertical lines'), vBar)),
      h('div', { class: 'te-toolbar-row' }, formatBar,
        h('span', { class: 'muted small' }, 'Tab / Enter to move · paste cells from Excel or Sheets · click the small bars on the edges to add or remove single lines')),
      gridHost,
      h('div', { class: 'te-options' },
        opt('Header row (bold)', 'header'),
        opt('Bold first column', 'boldFirstCol'),
        h('label', { class: 'te-inline' }, 'Text size', select(SIZES, 'fontSize')),
        opt('Numbered table with caption', 'float', { onChange: () => { floatFields.hidden = !model.float; } })),
      floatFields,
      pkgNote,
      showCode,
      h('div', { class: 'row end' },
        h('button', { type: 'button', class: 'btn', onclick: () => close(false) }, 'Cancel'),
        h('button', { type: 'button', class: 'btn primary', onclick: submit }, editing ? 'Update table' : 'Insert table')));
  }, { size: 'xl' });
}

export { findTableAt };
