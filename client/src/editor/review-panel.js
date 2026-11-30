// The Review side panel: suggestions in the open file (accept / reject) and comment threads.
import { h, clear, icon, toast, confirmDialog, timeAgo } from '../dom.js';
import { api } from '../api.js';
import { suggestionsOf, resolveSuggestions, selectionAnchor, showThreads, activateThread, anchorRange } from './review.js';

const short = (s, n = 60) => (s.length > n ? `${s.slice(0, n)}…` : s);

export class ReviewPanel {
  /**
   * ctx: { projectId, me, role(), view() (current CodeMirror view or null), path() (current file),
   *        jump(path, from, to), onCount(n) }
   */
  constructor(host, ctx) {
    Object.assign(this, { host, ctx });
    this.threads = [];
    this.filter = 'open';
    this.scope = 'file';
    this.activeThread = null;
    this.draft = null; // { path, anchor, quote }
    this.unread = 0;
    this.list = h('div', { class: 'rv-body' });
    clear(host, h('div', { class: 'rv' }, this.list));
    this.load();
  }

  can(min) { return { viewer: 1, reviewer: 2, editor: 3, owner: 4 }[this.ctx.role()] >= { viewer: 1, reviewer: 2, editor: 3, owner: 4 }[min]; }

  async load() {
    try { this.threads = (await api.get(`/api/projects/${this.ctx.projectId}/comments`)).threads; } catch { return; }
    this.syncEditor();
    this.draw();
  }

  /** Re-draw the highlights in the open file. */
  syncEditor() {
    const view = this.ctx.view();
    if (!view) return;
    showThreads(view, this.threads.filter((t) => t.path === this.ctx.path()));
    if (this.activeThread) activateThread(view, this.activeThread);
  }

  fileChanged() { this.syncEditor(); this.draw(); }

  /** Start a comment on the editor's selection. */
  startComment(view) {
    const a = selectionAnchor(view);
    if (!a) return;
    this.draft = { path: this.ctx.path(), ...a };
    this.ctx.show();
    this.draw();
    setTimeout(() => this.host.querySelector('.rv-draft textarea')?.focus(), 0);
  }

  openThread(id) {
    const t = this.threads.find((x) => x.id === id);
    if (!t) return;
    this.activeThread = id;
    if (t.resolved) this.filter = 'resolved';
    if (t.path !== this.ctx.path()) this.scope = 'all';
    this.ctx.show();
    const view = this.ctx.view();
    if (view && t.path === this.ctx.path()) activateThread(view, id);
    this.draw();
    setTimeout(() => this.host.querySelector(`[data-tid="${id}"]`)?.scrollIntoView({ block: 'nearest', behavior: 'smooth' }), 0);
  }

  jumpToThread(t) {
    this.activeThread = t.id;
    this.ctx.jump(t.path, null, null, () => {
      const view = this.ctx.view();
      if (!view) return;
      this.syncEditor();
      const r = anchorRange(view, t.anchor);
      if (r) view.dispatch({ selection: { anchor: r.from, head: r.to }, scrollIntoView: true });
    });
    this.draw();
  }

  // ------------------------------------------------------------ drawing
  draw() {
    const view = this.ctx.view();
    const path = this.ctx.path();
    const suggestions = view ? suggestionsOf(view.state) : [];
    const canDecide = this.can('editor');
    const me = this.ctx.me.id;

    const suggSection = h('section', { class: 'rv-sec' },
      h('div', { class: 'rv-head' },
        h('h4', {}, `Suggestions${path ? ` in ${path.split('/').pop()}` : ''}`, suggestions.length ? h('span', { class: 'count' }, suggestions.length) : null),
        canDecide && suggestions.length > 1 && h('div', { class: 'row' },
          h('button', { class: 'btn small', type: 'button', onclick: () => this.decide(null, true) }, 'Accept all'),
          h('button', { class: 'btn small', type: 'button', onclick: () => this.decide(null, false) }, 'Reject all'))),
      suggestions.length
        ? suggestions.map((s) => {
          const text = view.state.sliceDoc(s.from, s.to);
          const mine = s.by === me;
          return h('div', { class: `rv-sugg ${s.kind}` },
            h('button', { class: 'rv-sugg-main', type: 'button', onclick: () => { view.dispatch({ selection: { anchor: s.from, head: s.to }, scrollIntoView: true }); view.focus(); } },
              h('span', { class: 'rv-who' }, h('i', { style: { background: s.color || '#888' } }), h('span', {}, s.name || 'Someone'), h('span', { class: 'muted small' }, ` · ${timeAgo(s.at)}`)),
              h('span', { class: 'rv-what' }, s.kind === 'ins' ? 'Insert ' : 'Delete ', h(s.kind === 'ins' ? 'ins' : 'del', {}, short(text.replace(/\s+/g, ' ') || '(line break)')))),
            h('div', { class: 'rv-actions' },
              canDecide && h('button', { class: 'icon-btn small ok', type: 'button', title: 'Accept', 'aria-label': 'Accept', onclick: () => this.decide([s.id], true) }, icon('check', 14)),
              (canDecide || mine) && h('button', { class: 'icon-btn small', type: 'button', title: mine && !canDecide ? 'Withdraw' : 'Reject', 'aria-label': 'Reject', onclick: () => this.decide([s.id], false) }, icon('x', 14))));
        })
        : h('p', { class: 'muted small rv-empty' }, this.ctx.role() === 'reviewer'
          ? 'None yet. Edit the text as usual: your changes are kept as suggestions for the editors to accept or reject.'
          : this.can('editor') ? 'None. Switch to Suggesting (above the editor) and your edits become suggestions others can accept or reject.' : 'None in this file.'));

    const visible = this.threads.filter((t) => (this.filter === 'open' ? !t.resolved : !!t.resolved) && (this.scope === 'all' || t.path === path));
    const openCount = this.threads.filter((t) => !t.resolved).length;
    const comments = h('section', { class: 'rv-sec' },
      h('div', { class: 'rv-head' }, h('h4', {}, 'Comments', openCount ? h('span', { class: 'count' }, openCount) : null)),
      h('div', { class: 'rv-filters' },
        h('div', { class: 'te-seg' }, [['open', 'Open'], ['resolved', 'Resolved']].map(([v, l]) => h('button', { class: `te-seg-btn ${this.filter === v ? 'on' : ''}`, type: 'button', onclick: () => { this.filter = v; this.draw(); } }, l))),
        h('div', { class: 'te-seg' }, [['file', 'This file'], ['all', 'All files']].map(([v, l]) => h('button', { class: `te-seg-btn ${this.scope === v ? 'on' : ''}`, type: 'button', onclick: () => { this.scope = v; this.draw(); } }, l)))),
      this.draft && this.draftCard(),
      visible.length ? visible.map((t) => this.threadCard(t)) : !this.draft && h('p', { class: 'muted small rv-empty' }, this.can('reviewer')
        ? (this.filter === 'open' ? 'No open comments. Select some text and click “Comment” (or press Ctrl+Alt+M).' : 'No resolved comments.')
        : 'No comments.'));

    clear(this.list, suggSection, comments,
      h('p', { class: 'muted small rv-note' }, 'The PDF shows suggested insertions; suggested deletions disappear from it once accepted.'));
  }

  draftCard() {
    const ta = h('textarea', { rows: 3, placeholder: 'Add a comment…', 'aria-label': 'Comment' });
    const send = async () => {
      if (!ta.value.trim()) return;
      try {
        const { thread } = await api.post(`/api/projects/${this.ctx.projectId}/comments`, { path: this.draft.path, anchor: this.draft.anchor, quote: this.draft.quote, body: ta.value });
        this.draft = null;
        this.threads.push(thread);
        this.activeThread = thread.id;
        this.syncEditor();
        this.draw();
      } catch (err) { toast(err.message, 'error'); }
    };
    ta.addEventListener('keydown', (e) => { if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); send(); } if (e.key === 'Escape') { this.draft = null; this.draw(); } });
    return h('div', { class: 'rv-thread rv-draft active' },
      h('blockquote', {}, short(this.draft.quote, 140)), ta,
      h('div', { class: 'row end' }, h('button', { class: 'btn small', type: 'button', onclick: () => { this.draft = null; this.draw(); } }, 'Cancel'), h('button', { class: 'btn small primary', type: 'button', onclick: send }, 'Comment')));
  }

  threadCard(t) {
    const canComment = this.can('reviewer');
    const canDelete = t.author.id === this.ctx.me.id || this.can('editor');
    const reply = h('textarea', { rows: 1, placeholder: t.resolved ? 'Reply to reopen…' : 'Reply…', 'aria-label': 'Reply' });
    const sendReply = async () => {
      if (!reply.value.trim()) return;
      try { await api.post(`/api/projects/${this.ctx.projectId}/comments/${t.id}/replies`, { body: reply.value }); reply.value = ''; await this.load(); } catch (err) { toast(err.message, 'error'); }
    };
    reply.addEventListener('keydown', (e) => { if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); sendReply(); } });
    reply.addEventListener('input', () => { reply.rows = Math.min(6, Math.max(1, reply.value.split('\n').length)); });
    return h('div', { class: `rv-thread ${t.id === this.activeThread ? 'active' : ''} ${t.resolved ? 'resolved' : ''}`, dataset: { tid: t.id } },
      h('button', { class: 'rv-quote', type: 'button', title: `Go to ${t.path}`, onclick: () => this.jumpToThread(t) },
        this.scope === 'all' && h('span', { class: 'rv-file' }, t.path), h('blockquote', {}, short(t.quote || '…', 140))),
      t.messages.map((m) => h('div', { class: 'rv-msg' },
        h('div', { class: 'rv-who' }, h('i', { style: { background: m.author.color } }), h('span', {}, m.author.name), h('span', { class: 'muted small' }, ` · ${timeAgo(m.createdAt)}${m.editedAt ? ' · edited' : ''}`)),
        h('div', { class: 'rv-text' }, m.body))),
      t.resolved && h('p', { class: 'muted small' }, `Resolved by ${t.resolved.by.name} · ${timeAgo(t.resolved.at)}`),
      canComment && h('div', { class: 'rv-reply' }, reply, h('button', { class: 'btn small', type: 'button', onclick: sendReply }, 'Reply')),
      h('div', { class: 'rv-thread-actions' },
        canComment && h('button', { class: 'linkish small', type: 'button', onclick: () => this.resolve(t, !t.resolved) }, t.resolved ? 'Reopen' : 'Resolve'),
        canDelete && h('button', { class: 'linkish small danger', type: 'button', onclick: () => this.remove(t) }, 'Delete')));
  }

  // ------------------------------------------------------------ actions
  decide(ids, accept) {
    const view = this.ctx.view();
    if (!view) return;
    const n = resolveSuggestions(view, ids, accept);
    if (!ids && n) toast(`${accept ? 'Accepted' : 'Rejected'} ${n} suggestion${n === 1 ? '' : 's'}`, 'success');
    setTimeout(() => this.draw(), 50);
  }

  async resolve(t, resolved) {
    try { await api.patch(`/api/projects/${this.ctx.projectId}/comments/${t.id}`, { resolved }); await this.load(); } catch (err) { toast(err.message, 'error'); }
  }

  async remove(t) {
    if (!(await confirmDialog('Delete this comment?', 'The whole discussion is removed for everyone.', { okLabel: 'Delete', danger: true }))) return;
    try { await api.del(`/api/projects/${this.ctx.projectId}/comments/${t.id}`); await this.load(); } catch (err) { toast(err.message, 'error'); }
  }
}
