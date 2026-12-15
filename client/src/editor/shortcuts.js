// A cheat sheet of the editor's keyboard shortcuts and typing helpers.
import { h, modal } from '../dom.js';

const mac = /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent);
const k = (s) => s.replace(/Mod/g, mac ? '⌘' : 'Ctrl').replace(/Alt/g, mac ? '⌥' : 'Alt').replace(/Shift/g, mac ? '⇧' : 'Shift');

const GROUPS = [
  ['Writing', [
    ['\\itemize, \\figure, \\table, \\align… then Tab', 'Insert a whole block (also from \\begin{…})'],
    ['Tab / Shift+Tab', 'Next / previous field of an inserted block or command'],
    ['Tab or Enter', 'Accept the highlighted suggestion'],
    ['Mod+Space', 'Show suggestions'],
    ['Enter after \\begin{…}', 'Close the environment (and start the first \\item in a list)'],
    ['Enter in a list', 'New \\item; on an empty \\item, leave the list'],
    ['Tab / Shift+Tab on an empty \\item', 'Nest the item in a sub-list / move it back out'],
    ['Shift+Enter', 'New line without a new \\item'],
    ['Mod+B / Mod+I', 'Bold / italic'],
    ['$ with text selected', 'Put the selection in $…$'],
    ['\\[  \\(  \\{', 'Closed automatically'],
  ]],
  ['Moving around', [
    ['Mod+click or F12 on \\ref, \\cite, \\input', 'Go to the label, the bibliography entry or the file'],
    ['Mod+F / Mod+H', 'Find / replace in this file'],
    ['Mod+Shift+F', 'Search all files'],
    ['Mod+Alt+M', 'Comment on the selected text'],
    ['Mod+G', 'Next match'],
  ]],
  ['Editing lines', [
    ['Mod+/', 'Comment or uncomment lines (%)'],
    ['Alt+↑ / Alt+↓', 'Move lines up / down'],
    ['Shift+Alt+↓', 'Duplicate lines'],
    ['Mod+D', 'Select the next occurrence (several cursors)'],
    ['Alt+click', 'Add a cursor'],
    ['Mod+]  /  Mod+[', 'Indent / outdent'],
    ['Shift+Alt+F', 'Tidy up the layout'],
    ['Mod+Z / Mod+Shift+Z', 'Undo / redo'],
  ]],
  ['Compiling', [
    ['Mod+S or Mod+Enter', 'Compile'],
  ]],
];

export function shortcutsDialog() {
  modal('Keyboard shortcuts', (close) => h('div', { class: 'shortcuts' },
    GROUPS.map(([title, rows]) => h('section', {},
      h('h4', {}, title),
      h('table', {}, rows.map(([keys, what]) => h('tr', {}, h('td', {}, h('kbd', {}, k(keys))), h('td', {}, what)))))),
    h('p', { class: 'muted small' }, 'Typing helpers can be switched off in the ⋯ menu above the editor.'),
    h('div', { class: 'row end' }, h('button', { class: 'btn primary', type: 'button', onclick: () => close() }, 'Done'))), { wide: true });
}
