// Side panels: compile log/issues, and project chat.
import { h, clear, icon, avatar, timeAgo } from '../dom.js';

export function issueCounts(result) {
  const errors = result?.errors || [];
  return { errors: errors.filter((e) => e.level === 'error').length, warnings: errors.filter((e) => e.level === 'warning').length };
}

export function renderIssues(container, result, { onJump, onShowRaw }) {
  if (!result) {
    clear(container, h('p', { class: 'muted pad' }, 'Compile the project to see errors and warnings here.'));
    return;
  }
  const groups = { error: [], warning: [], typesetting: [], minor: [] };
  for (const e of result.errors) (groups[e.level] || groups.minor).push(e);
  const item = (e) => h('button', {
    class: `issue issue-${e.level}`,
    disabled: !e.file,
    onclick: () => e.file && onJump(e.file, e.line),
    title: e.file ? `Go to ${e.file}${e.line ? `:${e.line}` : ''}` : '',
  },
  h('span', { class: 'issue-loc' }, e.file ? `${e.file}${e.line ? `:${e.line}` : ''}` : 'Project', e.count > 1 ? h('span', { class: 'issue-count' }, `×${e.count}`) : null),
  h('span', { class: 'issue-msg' }, e.message),
  e.hint && h('span', { class: 'issue-hint' }, e.hint));

  const summary = {
    success: ['ok', groups.warning.length ? `Compiled · ${groups.warning.length} thing${groups.warning.length === 1 ? '' : 's'} to check` : 'Compiled successfully'],
    error: ['warn', 'Compiled with errors — the PDF may be incomplete'],
    failure: ['bad', 'Compilation failed — no PDF produced'],
    timeout: ['bad', 'Compilation timed out'],
  }[result.status] || ['warn', result.status];
  const sum = (list) => list.reduce((a, e) => a + (e.count || 1), 0);

  clear(container,
    h('div', { class: `compile-summary ${summary[0]}` }, summary[1], h('span', { class: 'muted small' }, ` · ${(result.durationMs / 1000).toFixed(1)} s`)),
    groups.error.length > 0 && h('section', {}, h('h4', {}, `Errors (${groups.error.length})`),
      groups.error.length > 1 && h('p', { class: 'muted small issue-tip' }, 'Fix the first error first: later ones are often caused by it.'),
      groups.error.map(item)),
    groups.warning.length > 0 && h('section', {}, h('h4', {}, `Warnings (${groups.warning.length})`), groups.warning.map(item)),
    groups.typesetting.length > 0 && h('details', {}, h('summary', {}, `Layout notes (${sum(groups.typesetting)})`),
      h('p', { class: 'muted small issue-tip' }, 'A line or page is slightly too full or too empty. Only worth fixing if you can see it in the PDF.'),
      groups.typesetting.map(item)),
    groups.minor.length > 0 && h('details', {}, h('summary', {}, `Minor messages (${sum(groups.minor)})`),
      h('p', { class: 'muted small issue-tip' }, 'Notices from packages that don\'t affect your document. Shown for completeness.'),
      groups.minor.map(item)),
    !groups.error.length && !groups.warning.length && h('p', { class: 'muted small pad' }, 'Nothing to fix.'),
    h('div', { class: 'row pad' }, h('button', { class: 'btn small', onclick: onShowRaw }, icon('log', 14), 'View raw log')));
}

export class ChatPanel {
  constructor(container, { send, me }) {
    this.me = me;
    this.list = h('div', { class: 'chat-list', 'aria-live': 'polite' });
    this.input = h('textarea', { rows: 2, placeholder: 'Message your collaborators…', 'aria-label': 'Chat message' });
    this.input.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' && !e.shiftKey) {
        e.preventDefault();
        const body = this.input.value.trim();
        if (body) { send(body); this.input.value = ''; }
      }
    });
    clear(container, this.list, h('div', { class: 'chat-input' }, this.input, h('span', { class: 'muted small' }, 'Enter to send · Shift+Enter for a new line')));
    this.unread = 0;
  }

  setMessages(messages) {
    clear(this.list);
    if (!messages.length) this.list.append(h('p', { class: 'muted pad small' }, 'No messages yet. Chat is saved with the project.'));
    messages.forEach((m) => this.add(m, false));
  }

  add(m, live = true) {
    this.list.querySelector(':scope > p.muted')?.remove();
    const mine = m.user.id === this.me.id;
    const prev = this.list.lastElementChild;
    const grouped = prev && prev.dataset.user === m.user.id && m.createdAt - Number(prev.dataset.ts) < 5 * 60_000;
    const el = h('div', { class: `chat-msg ${mine ? 'mine' : ''} ${grouped ? 'grouped' : ''}`, dataset: { user: m.user.id, ts: String(m.createdAt) } },
      !grouped && h('div', { class: 'chat-meta' }, avatar(m.user, 20), h('strong', {}, mine ? 'You' : m.user.name), h('span', { class: 'muted small' }, timeAgo(m.createdAt))),
      h('div', { class: 'chat-body' }, m.body));
    this.list.append(el);
    this.list.scrollTop = this.list.scrollHeight;
    if (live && !mine) this.unread += 1;
  }
}
