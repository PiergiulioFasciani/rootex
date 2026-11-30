// Search (and replace) across every text file of the project, in the side panel.
import { h, clear, icon, toast, confirmDialog } from '../dom.js';
import { api } from '../api.js';

export class ProjectSearch {
  constructor(host, { projectId, canEdit, open }) {
    Object.assign(this, { host, projectId, canEdit, open });
    this.opts = { matchCase: false, wholeWord: false, regex: false };
    this.result = null;
    this.collapsed = new Set();
    this.timer = null;
    this.seq = 0;

    this.input = h('input', { type: 'search', placeholder: 'Search all files', 'aria-label': 'Search all files', spellcheck: 'false' });
    this.replaceInput = h('input', { type: 'text', placeholder: 'Replace with', 'aria-label': 'Replace with', spellcheck: 'false' });
    const toggle = (key, label, title) => {
      const b = h('button', { class: 'ps-opt', type: 'button', title, 'aria-pressed': 'false', onclick: () => {
        this.opts[key] = !this.opts[key];
        b.setAttribute('aria-pressed', String(this.opts[key]));
        b.classList.toggle('on', this.opts[key]);
        this.schedule(0);
      } }, label);
      return b;
    };
    this.replaceRow = h('div', { class: 'ps-row', hidden: true }, this.replaceInput,
      h('button', { class: 'btn small', type: 'button', title: 'Replace every match in the project', onclick: () => this.replaceAll() }, 'All'));
    this.replaceToggle = h('button', { class: 'icon-btn small', type: 'button', title: 'Replace', 'aria-label': 'Show replace', onclick: () => {
      this.replaceRow.hidden = !this.replaceRow.hidden;
      this.replaceToggle.classList.toggle('on', !this.replaceRow.hidden);
      if (!this.replaceRow.hidden) this.replaceInput.focus();
      this.draw();
    } }, icon('replace', 15));
    this.summary = h('div', { class: 'ps-summary muted small', role: 'status' });
    this.list = h('div', { class: 'ps-results' });
    clear(host, h('div', { class: 'ps' },
      h('div', { class: 'ps-row' }, this.input, this.replaceToggle),
      h('div', { class: 'ps-opts' }, toggle('matchCase', 'Aa', 'Match case'), toggle('wholeWord', 'ab', 'Whole words only'), toggle('regex', '.*', 'Regular expression')),
      this.replaceRow, this.summary, this.list));
    this.input.addEventListener('input', () => this.schedule());
    this.input.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); this.schedule(0); } });
    this.replaceInput.addEventListener('input', () => this.draw());
  }

  focus(text = '') {
    if (text && !text.includes('\n')) { this.input.value = text; this.schedule(0); }
    this.replaceToggle.hidden = !this.canEdit();
    setTimeout(() => { this.input.focus(); this.input.select(); }, 0);
  }

  schedule(ms = 300) {
    clearTimeout(this.timer);
    this.timer = setTimeout(() => this.run(), ms);
  }

  query() { return { q: this.input.value, ...this.opts }; }

  async run() {
    const q = this.input.value;
    if (!q) { this.result = null; this.summary.textContent = ''; clear(this.list); return; }
    const seq = ++this.seq;
    this.summary.textContent = 'Searching…';
    try {
      const r = await api.post(`/api/projects/${this.projectId}/search`, this.query());
      if (seq !== this.seq) return;
      this.result = r;
    } catch (err) {
      if (seq !== this.seq) return;
      this.result = null;
      this.summary.textContent = err.message;
      clear(this.list);
      return;
    }
    this.draw();
  }

  /** What a match turns into, for the replace preview. */
  preview(m) {
    if (this.replaceRow.hidden) return null;
    const rep = this.replaceInput.value;
    if (!this.opts.regex) return rep;
    try {
      const re = new RegExp(this.input.value, `u${this.opts.matchCase ? '' : 'i'}`);
      return m.match.replace(re, rep);
    } catch { return rep; }
  }

  draw() {
    const r = this.result;
    if (!r) return;
    const nFiles = r.files.length;
    this.summary.textContent = r.total
      ? `${r.total.toLocaleString()} result${r.total === 1 ? '' : 's'} in ${nFiles} file${nFiles === 1 ? '' : 's'}${r.truncated ? ' (showing the first 2,000)' : ''}`
      : 'No results.';
    const byFile = new Map();
    for (const m of r.matches) {
      if (!byFile.has(m.path)) byFile.set(m.path, []);
      byFile.get(m.path).push(m);
    }
    const editable = this.canEdit() && !this.replaceRow.hidden;
    clear(this.list, [...byFile].map(([path, matches]) => {
      const open = !this.collapsed.has(path);
      const count = r.files.find((f) => f.path === path)?.count || matches.length;
      return h('div', { class: 'ps-file' },
        h('div', { class: 'ps-file-head' },
          h('button', { class: 'ps-file-name', type: 'button', 'aria-expanded': String(open), onclick: () => { open ? this.collapsed.add(path) : this.collapsed.delete(path); this.draw(); } },
            icon(open ? 'chevron-down' : 'chevron', 12), h('span', { class: 'ps-path', title: path }, path), h('span', { class: 'count' }, count)),
          editable && h('button', { class: 'icon-btn small', type: 'button', title: `Replace all in ${path}`, onclick: () => this.replaceAll([path]) }, icon('replace', 13))),
        open && matches.map((m) => {
          const rep = this.preview(m);
          return h('div', { class: 'ps-match' },
            h('button', { class: 'ps-match-main', type: 'button', title: `${path}:${m.line}`, onclick: () => this.open(m) },
              h('span', { class: 'ps-line' }, m.line),
              h('span', { class: 'ps-text' }, m.before.trimStart().length > 16 ? `…${m.before.slice(-16)}` : m.before.trimStart(),
                rep !== null ? [h('del', {}, m.match), h('ins', {}, rep)] : h('mark', {}, m.match), m.after)),
            editable && h('button', { class: 'icon-btn small ps-one', type: 'button', title: 'Replace this one', onclick: () => this.replaceOne(m) }, icon('check', 12)));
        }));
    }));
  }

  async replaceOne(m) {
    try {
      await api.post(`/api/projects/${this.projectId}/replace`, { ...this.query(), replacement: this.replaceInput.value, occurrence: { path: m.path, offset: m.offset, length: m.length } });
      await this.run();
    } catch (err) { toast(err.message, 'error'); this.run(); }
  }

  async replaceAll(paths = null) {
    const r = this.result;
    if (!r?.total) return;
    const n = paths ? r.files.filter((f) => paths.includes(f.path)).reduce((a, f) => a + f.count, 0) : r.total;
    const where = paths ? paths[0] : `${r.files.length} file${r.files.length === 1 ? '' : 's'}`;
    if (n > 1 && !(await confirmDialog(`Replace ${n.toLocaleString()} matches?`,
      `Every “${this.input.value}” in ${where} becomes “${this.replaceInput.value}”. A version is saved first, so you can undo this from History.`, { okLabel: 'Replace all' }))) return;
    try {
      const res = await api.post(`/api/projects/${this.projectId}/replace`, { ...this.query(), replacement: this.replaceInput.value, ...(paths ? { paths } : {}) });
      toast(`Replaced ${res.count.toLocaleString()} match${res.count === 1 ? '' : 'es'}`, 'success');
      await this.run();
    } catch (err) { toast(err.message, 'error'); }
  }
}
