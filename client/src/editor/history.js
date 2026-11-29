// Project history viewer: versions on the left, what changed on the right, restore and labels.
import { diffLines } from 'diff';
import { h, clear, icon, modal, avatar, toast, confirmDialog, promptDialog, timeAgo } from '../dom.js';
import { api } from '../api.js';

const KIND = {
  created: ['Project created', 'kind-created'],
  auto: ['Automatic', 'kind-auto'],
  manual: ['Saved version', 'kind-manual'],
  'before-restore': ['Before a restore', 'kind-auto'],
  restore: ['Restored', 'kind-restore'],
};

function dayLabel(ts) {
  const d = new Date(ts);
  const today = new Date();
  const y = new Date(); y.setDate(today.getDate() - 1);
  if (d.toDateString() === today.toDateString()) return 'Today';
  if (d.toDateString() === y.toDateString()) return 'Yesterday';
  return d.toLocaleDateString(undefined, { weekday: 'long', day: 'numeric', month: 'long', year: d.getFullYear() === today.getFullYear() ? undefined : 'numeric' });
}
const time = (ts) => new Date(ts).toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' });

/** Render a unified diff with line numbers, collapsing long unchanged stretches. */
function renderDiff(oldText, newText) {
  const parts = diffLines(oldText, newText);
  const rows = [];
  let a = 1;
  let b = 1;
  const CONTEXT = 3;
  parts.forEach((part, idx) => {
    const lines = part.value.replace(/\n$/, '').split('\n');
    if (part.added) { lines.forEach((l) => rows.push(['add', '', b++, l])); return; }
    if (part.removed) { lines.forEach((l) => rows.push(['del', a++, '', l])); return; }
    const first = idx === 0;
    const last = idx === parts.length - 1;
    if (lines.length > CONTEXT * 2 + 2 || (first && lines.length > CONTEXT + 1) || (last && lines.length > CONTEXT + 1)) {
      const head = first ? [] : lines.slice(0, CONTEXT);
      const tail = last ? [] : lines.slice(-CONTEXT);
      head.forEach((l) => rows.push(['ctx', a++, b++, l]));
      const skipped = lines.length - head.length - tail.length;
      rows.push(['skip', '', '', `${skipped} unchanged line${skipped === 1 ? '' : 's'}`]);
      a += skipped; b += skipped;
      tail.forEach((l) => rows.push(['ctx', a++, b++, l]));
    } else {
      lines.forEach((l) => rows.push(['ctx', a++, b++, l]));
    }
  });
  if (!parts.some((p) => p.added || p.removed)) return h('p', { class: 'muted pad' }, 'No differences in this file.');
  return h('div', { class: 'diff' }, rows.map(([kind, na, nb, text]) => kind === 'skip'
    ? h('div', { class: 'diff-skip' }, '⋯ ', text)
    : h('div', { class: `diff-line diff-${kind}` },
      h('span', { class: 'diff-num' }, na), h('span', { class: 'diff-num' }, nb),
      h('span', { class: 'diff-sign' }, kind === 'add' ? '+' : kind === 'del' ? '−' : ' '),
      h('span', { class: 'diff-text' }, text || ' '))));
}

export function historyDialog(project, { canEdit, onRestored }) {
  const base = `/api/projects/${project.id}`;
  return modal('Project history', (close) => {
    let snapshots = [];
    let selected = null;
    let mode = 'version'; // 'version' (vs previous) | 'now' (vs current files)
    let selectedFile = null;
    const list = h('div', { class: 'hist-list' });
    const detail = h('div', { class: 'hist-detail' });

    async function load(keepId) {
      snapshots = (await api.get(`${base}/history`)).snapshots;
      drawList();
      const pick = snapshots.find((s) => s.id === keepId) || snapshots[0];
      if (pick) select(pick);
    }

    function drawList() {
      const groups = [];
      for (const s of snapshots) {
        const day = dayLabel(s.createdAt);
        if (!groups.length || groups[groups.length - 1].day !== day) groups.push({ day, items: [] });
        groups[groups.length - 1].items.push(s);
      }
      clear(list,
        canEdit && h('button', {
          class: 'btn primary block', onclick: async () => {
            const label = await promptDialog('Save a version', { label: 'Name this version', value: '', placeholder: 'e.g. Sent to supervisor', okLabel: 'Save version', hint: 'Named versions are easy to find and are never thinned out.' });
            if (label === undefined) return;
            const { id } = await api.post(`${base}/history`, { label });
            toast('Version saved', 'success');
            load(id);
          },
        }, icon('history', 15), 'Save a version now'),
        groups.map((g) => h('section', {}, h('h4', {}, g.day), g.items.map((s) => {
          const [kindLabel, kindClass] = KIND[s.kind] || [s.kind, 'kind-auto'];
          const sum = s.summary || {};
          return h('button', {
            class: `hist-item ${selected?.id === s.id ? 'active' : ''}`, onclick: () => select(s),
          },
          h('div', { class: 'hist-top' }, h('span', { class: 'hist-time' }, time(s.createdAt)), h('span', { class: `hist-kind ${kindClass}` }, kindLabel)),
          s.label && h('div', { class: 'hist-label' }, s.label),
          h('div', { class: 'hist-meta' },
            h('span', { class: 'hist-authors' }, s.authors.slice(0, 4).map((u) => avatar(u, 18))),
            sum.files ? h('span', {}, h('span', { class: 'plus' }, `+${sum.added}`), ' ', h('span', { class: 'minus' }, `−${sum.removed}`), ` · ${sum.files} file${sum.files === 1 ? '' : 's'}`) : h('span', { class: 'muted' }, 'no changes')));
        }))));
    }

    async function select(s) {
      selected = s;
      selectedFile = null;
      drawList();
      await drawDetail();
    }

    async function drawDetail() {
      const s = selected;
      clear(detail, h('p', { class: 'muted pad' }, 'Loading…'));
      const info = await api.get(`${base}/history/${s.id}/files`);
      const changes = mode === 'now' ? (await api.get(`${base}/history/${s.id}/compare-current`)).changes : info.changes;
      if (!selectedFile || !changes.some((c) => c.path === selectedFile)) selectedFile = changes[0]?.path || null;
      const [kindLabel] = KIND[s.kind] || [s.kind];
      const diffHost = h('div', { class: 'hist-diff' });

      const actions = h('div', { class: 'row' },
        canEdit && h('button', { class: 'btn small', onclick: async () => {
          const label = await promptDialog('Name this version', { label: 'Name', value: s.label || '', okLabel: 'Save' });
          if (label === undefined) return;
          await api.patch(`${base}/history/${s.id}`, { label });
          load(s.id);
        } }, icon('edit', 14), s.label ? 'Rename' : 'Name it'),
        h('a', { class: 'btn small', href: `${base}/history/${s.id}/download.zip` }, icon('download', 14), 'Download .zip'),
        canEdit && h('button', { class: 'btn small primary', onclick: async () => {
          if (!(await confirmDialog('Restore this version?', `Every file goes back to how it was ${timeAgo(s.createdAt)} (${time(s.createdAt)}). Anyone editing sees the change live. The current state is saved first, so you can undo this from the history.`, { okLabel: 'Restore project' }))) return;
          const r = await api.post(`${base}/history/${s.id}/restore`, {});
          toast(r.changed.length ? `Restored ${r.changed.length} file${r.changed.length === 1 ? '' : 's'}` : 'Nothing to restore: already identical', 'success');
          onRestored?.();
          close(true);
        } }, icon('refresh', 14), 'Restore this version'));

      const modeSeg = h('div', { class: 'te-seg' },
        [['version', 'Changes in this version'], ['now', 'Compared with now']].map(([m, label]) => h('button', {
          class: `te-seg-btn ${mode === m ? 'on' : ''}`, onclick: () => { mode = m; drawDetail(); },
        }, label)));

      const fileChips = h('div', { class: 'hist-files' }, changes.length
        ? changes.map((c) => h('button', {
          class: `hist-file ${c.path === selectedFile ? 'active' : ''} st-${c.status}`,
          onclick: () => { selectedFile = c.path; drawDetail(); },
        }, h('span', { class: 'st' }, c.status === 'added' ? 'A' : c.status === 'deleted' ? 'D' : 'M'), c.path,
        (c.added || c.removed) ? h('span', { class: 'muted small' }, ` +${c.added} −${c.removed}`) : null))
        : h('span', { class: 'muted' }, mode === 'now' ? 'Identical to the current project.' : 'No file changes in this version.'));

      clear(detail,
        h('div', { class: 'hist-head' },
          h('div', {}, h('h3', { class: 'hist-title' }, s.label || `${kindLabel} · ${time(s.createdAt)}`),
            h('div', { class: 'muted small' }, `${dayLabel(s.createdAt)} at ${time(s.createdAt)}`, s.authors.length ? ` · by ${s.authors.map((u) => u.name).join(', ')}` : '')),
          actions),
        modeSeg, fileChips, diffHost);

      if (!selectedFile) return;
      const change = changes.find((c) => c.path === selectedFile);
      const fileUrl = (sid, p) => `${base}/history/${sid}/file?path=${encodeURIComponent(p)}`;
      const isText = !/\.(png|jpe?g|gif|pdf|eps|webp|zip)$/i.test(selectedFile);
      if (!isText) {
        clear(diffHost, h('p', { class: 'muted pad' }, 'Binary file — ', h('a', { href: `${fileUrl(s.id, selectedFile)}&download=1` }, 'download this version')));
        return;
      }
      const getText = async (url) => { try { return await api.get(url); } catch { return ''; } };
      let oldText;
      let newText;
      if (mode === 'now') {
        oldText = change?.status === 'added' ? '' : await getText(fileUrl(s.id, selectedFile));
        newText = change?.status === 'deleted' ? '' : await getText(`${base}/file?path=${encodeURIComponent(selectedFile)}`);
      } else {
        oldText = info.previousId && change?.status !== 'added' ? await getText(fileUrl(info.previousId, selectedFile)) : '';
        newText = change?.status === 'deleted' ? '' : await getText(fileUrl(s.id, selectedFile));
      }
      clear(diffHost,
        h('div', { class: 'row between hist-diff-bar' },
          h('span', { class: 'muted small' }, mode === 'now' ? 'Red: this version · Green: now' : 'Red: before · Green: this version'),
          canEdit && h('button', { class: 'btn small', onclick: async () => {
            if (!(await confirmDialog('Restore this file?', `${selectedFile} goes back to how it was in this version. The current state is saved first.`, { okLabel: 'Restore file' }))) return;
            await api.post(`${base}/history/${s.id}/restore`, { path: selectedFile });
            toast(`Restored ${selectedFile}`, 'success');
            onRestored?.();
            load(s.id);
          } }, icon('refresh', 14), 'Restore just this file')),
        renderDiff(oldText, newText));
    }

    load().catch((err) => clear(detail, h('p', { class: 'form-error' }, err.message)));
    return h('div', { class: 'hist' }, list, detail);
  }, { size: 'xl' });
}
