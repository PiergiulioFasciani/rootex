// Word-style formatting toolbar that writes LaTeX for you.
import { h, icon, menu } from '../dom.js';
import { fontControls } from './fontbar.js';

export function formattingToolbar(getEditor, { onTable, onFigure, projectId } = {}) {
  const fonts = fontControls({ getEditor, projectId });
  const run = (fn) => () => { const ed = getEditor(); if (ed) fn(ed); };
  const btn = (name, title, fn) => h('button', { class: 'tool-btn', title, 'aria-label': title, onclick: run(fn) }, icon(name, 15));

  const headingBtn = h('button', { class: 'tool-btn wide', title: 'Headings', 'aria-label': 'Headings' }, icon('heading', 15), icon('chevron', 10));
  headingBtn.addEventListener('click', () => menu(headingBtn, [
    ['Chapter', 'chapter'], ['Section', 'section'], ['Subsection', 'subsection'], ['Subsubsection', 'subsubsection'], ['Paragraph', 'paragraph'],
  ].map(([label, cmd]) => ({ label, onClick: run((ed) => ed.insert(`\\${cmd}{$sel$|}\n`)) }))));

  const mathBtn = h('button', { class: 'tool-btn wide', title: 'Math', 'aria-label': 'Math' }, icon('sigma', 15), icon('chevron', 10));
  mathBtn.addEventListener('click', () => menu(mathBtn, [
    { label: 'Inline math  $…$', onClick: run((ed) => ed.wrap('$', '$', 'x')) },
    { label: 'Numbered equation', onClick: run((ed) => ed.insert('\\begin{equation}\n  $sel$|\n  \\label{eq:}\n\\end{equation}\n')) },
    { label: 'Unnumbered equation', onClick: run((ed) => ed.insert('\\[\n  $sel$|\n\\]\n')) },
    { label: 'Aligned equations', onClick: run((ed) => ed.insert('\\begin{align}\n  a &= $| \\\\\n  b &= \n\\end{align}\n')) },
    { label: 'Fraction', onClick: run((ed) => ed.wrap('\\frac{', '}{}', 'a')) },
    { label: 'Matrix', onClick: run((ed) => ed.insert('\\begin{pmatrix}\n  $| & b \\\\\n  c & d\n\\end{pmatrix}')) },
  ]));

  const bar = h('div', { class: 'format-toolbar', role: 'toolbar', 'aria-label': 'Formatting' },
    headingBtn,
    h('span', { class: 'tool-sep' }),
    ...fonts.elements,
    h('span', { class: 'tool-sep' }),
    btn('bold', 'Bold (Ctrl+B)', (ed) => ed.wrap('\\textbf{', '}', 'bold text')),
    btn('italic', 'Italic (Ctrl+I)', (ed) => ed.wrap('\\textit{', '}', 'italic text')),
    ...fonts.styleElements,
    ...fonts.colorElements,
    h('span', { class: 'tool-sep' }),
    btn('list', 'Bulleted list', (ed) => ed.insert('\\begin{itemize}\n  \\item $sel$|\n\\end{itemize}\n')),
    btn('list-ordered', 'Numbered list', (ed) => ed.insert('\\begin{enumerate}\n  \\item $sel$|\n\\end{enumerate}\n')),
    h('span', { class: 'tool-sep' }),
    mathBtn,
    h('button', { class: 'tool-btn figure-btn', title: 'Insert or edit an image', 'aria-label': 'Image', onclick: () => { if (getEditor()) onFigure?.(); } }, icon('image', 15)),
    h('button', { class: 'tool-btn table-btn', title: 'Insert or edit a table', 'aria-label': 'Table', onclick: () => { if (getEditor()) onTable?.(); } }, icon('table', 15)),
    h('span', { class: 'tool-sep' }),
    btn('quote', 'Citation', (ed) => ed.wrap('\\cite{', '}', '')),
    btn('hash', 'Cross-reference', (ed) => ed.wrap('\\ref{', '}', '')),
    btn('link', 'Link', (ed) => ed.wrap('\\href{https://}{', '}', 'link text')));
  bar.refreshFonts = fonts.refresh;
  return bar;
}
