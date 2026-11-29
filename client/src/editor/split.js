// "Split into files": move each chapter/section of the current file into its own file and
// replace it with \input{…}, the usual way to keep long documents manageable.
import { h, clear, modal, toast, icon } from '../dom.js';
import { api } from '../api.js';
import { structureField } from './latex-structure.js';

const STOP = /^\s*\\(end\{document\}|appendix\b|bibliography\{|bibliographystyle|printbibliography|begin\{thebibliography\})/;

function slugify(title, used) {
  let base = title.toLowerCase().normalize('NFKD').replace(/[̀-ͯ]/g, '')
    .replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40) || 'section';
  let slug = base;
  for (let n = 2; used.has(slug); n++) slug = `${base}-${n}`;
  used.add(slug);
  return slug;
}

/** Work out the parts: each heading at `level` up to the next heading at that level or above. */
export function planSplit(state, level) {
  const { headings } = state.field(structureField);
  const doc = state.doc;
  const parts = [];
  const used = new Set();
  const tops = headings.filter((h) => h.level <= level);
  tops.forEach((hd, i) => {
    if (hd.level !== level) return;
    let endLine = doc.lines;
    const next = tops[i + 1];
    if (next) endLine = next.line - 1;
    for (let n = hd.line + 1; n <= endLine; n++) if (STOP.test(doc.line(n).text)) { endLine = n - 1; break; }
    while (endLine > hd.line && !doc.line(endLine).text.trim()) endLine--; // leave trailing blank lines in place
    parts.push({ title: hd.title, from: doc.line(hd.line).from, to: doc.line(endLine).to, lines: endLine - hd.line + 1, slug: slugify(hd.title, used) });
  });
  return parts;
}

export function splitDialog({ view, projectId, currentPath, existingFiles, onDone }) {
  const { headings } = view.state.field(structureField);
  const levels = [...new Set(headings.map((x) => x.level))].sort();
  const names = { 1: 'chapter', 2: 'section', 3: 'subsection' };
  let level = levels.includes(1) ? 1 : 2;
  const dir = currentPath.includes('/') ? currentPath.slice(0, currentPath.lastIndexOf('/') + 1) : '';

  return modal('Split into files', (close) => {
    const folder = h('input', { type: 'text', value: level === 1 ? 'chapters' : 'sections' });
    const levelSel = h('select', {}, [1, 2, 3].filter((l) => levels.includes(l)).map((l) => h('option', { value: l }, `Each ${names[l]}`)));
    levelSel.value = String(level);
    const preview = h('div', { class: 'split-preview' });
    const err = h('p', { class: 'form-error' });
    let parts = [];
    let chosen = new Set();

    const draw = () => {
      parts = planSplit(view.state, level);
      chosen = new Set(parts.map((_, i) => i));
      const base = folder.value.trim().replace(/^\/+|\/+$/g, '');
      clear(preview, parts.length
        ? parts.map((p, i) => {
          const cb = h('input', { type: 'checkbox', checked: true });
          cb.addEventListener('change', () => { if (cb.checked) chosen.add(i); else chosen.delete(i); });
          const path = `${dir}${base ? `${base}/` : ''}${p.slug}.tex`;
          const exists = existingFiles.includes(path);
          return h('label', { class: 'split-row' }, cb,
            h('span', { class: 'split-title' }, p.title),
            h('span', { class: 'split-arrow' }, '→'),
            h('code', { class: exists ? 'exists' : '' }, path),
            h('span', { class: 'muted small' }, `${p.lines} lines`));
        })
        : h('p', { class: 'muted' }, `No ${names[level]}s found in this file.`));
    };
    levelSel.addEventListener('change', () => { level = Number(levelSel.value); draw(); });
    folder.addEventListener('input', draw);
    draw();

    const go = async () => {
      err.textContent = '';
      const base = folder.value.trim().replace(/^\/+|\/+$/g, '');
      const todo = parts.filter((_, i) => chosen.has(i));
      if (!todo.length) { err.textContent = 'Nothing selected.'; return; }
      const doc = view.state.doc;
      const files = todo.map((p) => ({ ...p, path: `${dir}${base ? `${base}/` : ''}${p.slug}.tex`, text: doc.sliceString(p.from, p.to) + '\n' }));
      const clash = files.find((f) => existingFiles.includes(f.path));
      if (clash) { err.textContent = `${clash.path} already exists. Choose another folder.`; return; }
      try {
        for (const f of files) await api.post(`/api/projects/${projectId}/files`, { path: f.path, content: f.text });
      } catch (ex) {
        err.textContent = `Could not create the files: ${ex.message}`;
        return;
      }
      // \input paths are relative to the main document's folder (where LaTeX runs).
      view.dispatch({
        changes: files.map((f) => ({ from: f.from, to: f.to, insert: `\\input{${f.path.replace(/\.tex$/, '')}}` })),
        userEvent: 'input.split',
      });
      toast(`Moved ${files.length} ${names[level]}${files.length === 1 ? '' : 's'} into separate files`, 'success');
      onDone?.(files.map((f) => f.path));
      close(true);
    };

    return h('div', { class: 'stack' },
      h('p', { class: 'muted' }, 'Each part becomes its own .tex file and is replaced here by an ', h('code', {}, '\\input'), ' line. The PDF stays exactly the same.'),
      h('div', { class: 'row' }, h('label', { class: 'grow' }, 'Split at', levelSel), h('label', { class: 'grow' }, 'Into the folder', folder)),
      preview, err,
      h('div', { class: 'row end' },
        h('button', { class: 'btn', onclick: () => close(false) }, 'Cancel'),
        h('button', { class: 'btn primary', onclick: go }, icon('scissors', 14), 'Split')));
  }, { wide: true });
}
