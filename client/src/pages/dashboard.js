import { h, clear, icon, menu, promptDialog, confirmDialog, toast, timeAgo, ROLE_LABELS, modal } from '../dom.js';
import { api, session } from '../api.js';
import { navigate } from '../main.js';
import { topbar } from './common.js';

export async function renderDashboard(root) {
  let projects = [];
  let filter = 'all';
  let query = '';
  const list = h('div', { class: 'project-list' });
  const tabs = h('div', { class: 'tabs', role: 'tablist' });

  async function load() {
    projects = (await api.get('/api/projects')).projects;
    draw();
  }

  function draw() {
    const counts = {
      all: projects.length,
      mine: projects.filter((p) => p.role === 'owner').length,
      shared: projects.filter((p) => p.role !== 'owner').length,
    };
    clear(tabs, ...[['all', 'All projects'], ['mine', 'Owned by me'], ['shared', 'Shared with me']].map(([k, label]) =>
      h('button', { class: `tab ${filter === k ? 'active' : ''}`, role: 'tab', 'aria-selected': String(filter === k), onclick: () => { filter = k; draw(); } },
        label, h('span', { class: 'count' }, counts[k]))));

    const shown = projects
      .filter((p) => filter === 'all' || (filter === 'mine' ? p.role === 'owner' : p.role !== 'owner'))
      .filter((p) => !query || p.name.toLowerCase().includes(query));

    if (!projects.length) {
      clear(list, h('div', { class: 'empty' },
        h('h3', {}, 'No projects yet'),
        h('p', { class: 'muted' }, 'Create a new project, start from the paper template, or upload a .zip from Overleaf or your computer.'),
        h('div', { class: 'row center' },
          h('button', { class: 'btn primary', onclick: () => create('paper') }, icon('plus'), 'Start from paper template'),
          h('button', { class: 'btn', onclick: importZip }, icon('upload'), 'Upload .zip'))));
      return;
    }
    clear(list,
      h('div', { class: 'project-row head' }, h('span', {}, 'Name'), h('span', {}, 'Owner'), h('span', {}, 'Your access'), h('span', {}, 'Last modified'), h('span')),
      shown.length ? shown.map(row) : h('p', { class: 'muted pad' }, 'No matching projects.'));
  }

  function row(p) {
    const more = h('button', { class: 'icon-btn', 'aria-label': `Actions for ${p.name}` }, icon('more'));
    more.addEventListener('click', (e) => {
      e.preventDefault(); e.stopPropagation();
      menu(more, [
        { label: 'Open', icon: 'file', onClick: () => navigate(`/project/${p.id}`) },
        { label: 'Download source (.zip)', icon: 'download', onClick: () => { location.href = `/api/projects/${p.id}/download.zip`; } },
        { label: 'Make a copy', icon: 'copy', onClick: () => copy(p) },
        p.role === 'owner' && { label: 'Rename', icon: 'edit', onClick: () => rename(p) },
        '-',
        p.role === 'owner'
          ? { label: 'Delete project', icon: 'trash', danger: true, onClick: () => remove(p) }
          : { label: 'Leave project', icon: 'logout', danger: true, onClick: () => leave(p) },
      ]);
    });
    return h('a', { class: 'project-row', href: `/project/${p.id}`, 'data-link': true },
      h('span', { class: 'project-name' }, icon('file'), p.name),
      h('span', { class: 'muted' }, p.role === 'owner' ? 'You' : p.ownerName),
      h('span', {}, h('span', { class: `role-pill role-${p.role}` }, ROLE_LABELS[p.role])),
      h('span', { class: 'muted' }, timeAgo(p.updatedAt)),
      more);
  }

  async function create(template) {
    const name = await promptDialog(template === 'paper' ? 'New project from paper template' : 'New blank project', {
      label: 'Project name', value: template === 'paper' ? 'My paper' : 'Untitled project', okLabel: 'Create',
    });
    if (!name) return;
    try {
      const { project } = await api.post('/api/projects', { name, template });
      navigate(`/project/${project.id}`);
    } catch (err) { toast(err.message, 'error'); }
  }

  function importZip() {
    const input = h('input', { type: 'file', accept: '.zip,application/zip' });
    input.addEventListener('change', async () => {
      const file = input.files[0];
      if (!file) return;
      const name = file.name.replace(/\.zip$/i, '');
      try {
        toast('Uploading…');
        const { project } = await api.upload(`/api/projects/import?name=${encodeURIComponent(name)}`, file, 'POST');
        navigate(`/project/${project.id}`);
      } catch (err) { toast(err.message, 'error', 6000); }
    });
    input.click();
  }

  async function rename(p) {
    const name = await promptDialog('Rename project', { label: 'Project name', value: p.name, okLabel: 'Rename' });
    if (!name) return;
    try { await api.patch(`/api/projects/${p.id}`, { name }); load(); } catch (err) { toast(err.message, 'error'); }
  }
  async function copy(p) {
    try { await api.post(`/api/projects/${p.id}/copy`, {}); toast('Copy created', 'success'); load(); } catch (err) { toast(err.message, 'error'); }
  }
  async function remove(p) {
    if (!(await confirmDialog('Delete project?', `"${p.name}" and all its files will be permanently deleted for everyone. This cannot be undone.`, { okLabel: 'Delete', danger: true }))) return;
    try { await api.del(`/api/projects/${p.id}`); toast('Project deleted'); load(); } catch (err) { toast(err.message, 'error'); }
  }
  async function leave(p) {
    if (!(await confirmDialog('Leave project?', `You will lose access to "${p.name}" unless someone invites you again.`, { okLabel: 'Leave', danger: true }))) return;
    try { await api.post(`/api/projects/${p.id}/leave`); load(); } catch (err) { toast(err.message, 'error'); }
  }

  const newBtn = h('button', { class: 'btn primary' }, icon('plus'), 'New project');
  newBtn.addEventListener('click', () => menu(newBtn, [
    { label: 'Blank project', icon: 'file-plus', onClick: () => create('blank') },
    { label: 'Paper template (sections + bibliography)', icon: 'file', onClick: () => create('paper') },
    '-',
    { label: 'Upload .zip', icon: 'upload', onClick: importZip },
  ]));

  clear(root,
    topbar(),
    h('main', { class: 'dashboard' },
      h('div', { class: 'dash-head' },
        h('h1', {}, `Hello, ${session.user.name.split(' ')[0]}`),
        h('div', { class: 'row' },
          h('input', { type: 'search', class: 'search', placeholder: 'Search projects…', 'aria-label': 'Search projects', oninput: (e) => { query = e.target.value.toLowerCase(); draw(); } }),
          newBtn)),
      tabs,
      list));
  document.title = 'Projects · RooTeX';

  try { await load(); } catch (err) { toast(err.message, 'error'); }
  const timer = setInterval(() => { if (document.visibilityState === 'visible') load().catch(() => {}); }, 30_000);
  return () => clearInterval(timer);
}

export { modal };
