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
        h('p', { class: 'muted' }, 'Start from a template (a plain article, or a journal such as the AER, Econometrica, Physical Review or IEEE), or upload a .zip from Overleaf or your computer.'),
        h('div', { class: 'row center' },
          h('button', { class: 'btn primary', onclick: () => templateGallery() }, icon('plus'), 'New project'),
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
        (p.role === 'owner' || p.role === 'editor') && { label: 'Download for another RooTeX', icon: 'download', hint: 'with comments and history', onClick: () => { location.href = `/api/projects/${p.id}/archive.zip`; } },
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

  function templateGallery(initial = 'paper') {
    let data = null;
    let chosen = initial;
    let category = 'general';
    let query = '';
    modal('New project', (close) => {
      const cats = h('nav', { class: 'tg-cats', 'aria-label': 'Template categories' });
      const grid = h('div', { class: 'tg-grid', role: 'listbox', 'aria-label': 'Templates' });
      const search = h('input', { type: 'search', placeholder: 'Search, e.g. AER or IEEE', 'aria-label': 'Search templates' });
      const name = h('input', { type: 'text', value: 'My paper', 'aria-label': 'Project name', required: true });
      const layoutSingle = h('input', { type: 'radio', name: 'tg-layout', value: 'single', checked: true });
      const layoutSplit = h('input', { type: 'radio', name: 'tg-layout', value: 'split' });
      const layoutBox = h('fieldset', { class: 'tg-layout' }, h('legend', {}, 'Files'),
        h('label', { class: 'radio-card' }, layoutSingle, h('span', {}, h('strong', {}, 'Everything in one file'), h('span', { class: 'muted small' }, 'Simplest. Best for most papers; you can split it later.'))),
        h('label', { class: 'radio-card' }, layoutSplit, h('span', {}, h('strong', {}, 'One file per section'), h('span', { class: 'muted small' }, 'main.tex plus a sections/ folder. Handy for long documents with several authors.'))));
      const err = h('p', { class: 'form-error', role: 'alert' });
      const createBtn = h('button', { class: 'btn primary', type: 'submit' }, 'Create project');
      const detail = h('div', { class: 'tg-detail' });

      const current = () => data?.templates.find((t) => t.id === chosen);
      const pick = (t) => {
        chosen = t.id;
        if (!name.dataset.edited) name.value = t.id === 'blank' ? 'Untitled project' : t.category === 'general' ? 'My paper' : `${t.name.replace(/\s*\(.*\)$/, '')} paper`;
      };
      function drawDetail() {
        const t = current();
        if (!t) return clear(detail);
        const splittable = t.splittable;
        layoutSplit.disabled = !splittable;
        if (!splittable) layoutSingle.checked = true;
        createBtn.disabled = t.missing.length > 0;
        clear(detail,
          h('strong', {}, t.name),
          h('span', { class: 'muted small' }, t.description),
          t.guidelines && h('a', { href: t.guidelines, target: '_blank', rel: 'noopener', class: 'small' }, t.official ? 'Class documentation ↗' : 'Journal guidelines ↗'),
          t.missing.length > 0 && h('span', { class: 'form-error small' }, `This server's TeX installation lacks ${t.missing.join(', ')}. Ask the admin to install it (MacTeX and the RooTeX Docker image include it).`));
      }
      function drawCats() {
        clear(cats, data.categories.map((c) => h('button', {
          type: 'button', class: `tg-cat ${!query && category === c.id ? 'active' : ''}`,
          onclick: () => {
            category = c.id; query = ''; search.value = '';
            const first = data.templates.find((t) => t.category === c.id && !t.missing.length) || data.templates.find((t) => t.category === c.id);
            if (first && current()?.category !== c.id) pick(first);
            drawCats(); drawGrid(); drawDetail();
          },
        }, c.name, h('span', { class: 'count' }, data.templates.filter((t) => t.category === c.id).length))));
      }
      function drawGrid() {
        const q = query.toLowerCase();
        const shown = data.templates.filter((t) => (q ? `${t.name} ${t.description}`.toLowerCase().includes(q) : t.category === category));
        clear(grid, shown.length ? shown.map((t) => h('button', {
          type: 'button', role: 'option', 'aria-selected': String(t.id === chosen),
          class: `tg-card ${t.id === chosen ? 'selected' : ''} ${t.missing.length ? 'unavailable' : ''}`,
          onclick: () => { pick(t); drawGrid(); drawDetail(); },
          ondblclick: () => form.requestSubmit(),
        },
        h('span', { class: 'tg-name' }, t.name),
        h('span', { class: 'tg-desc' }, t.description),
        h('span', { class: 'tg-tags' },
          t.official ? h('span', { class: 'tg-tag official' }, 'Official class') : t.category !== 'general' ? h('span', { class: 'tg-tag' }, 'Follows the guidelines') : null,
          t.missing.length ? h('span', { class: 'tg-tag warn' }, 'Not installed') : null))) : h('p', { class: 'muted pad' }, 'No templates match.'));
      }
      name.addEventListener('input', () => { name.dataset.edited = '1'; });
      search.addEventListener('input', () => { query = search.value.trim(); drawCats(); drawGrid(); });

      const form = h('form', {
        class: 'tg', onsubmit: async (e) => {
          e.preventDefault();
          const t = current();
          if (!t || t.missing.length) return;
          createBtn.disabled = true;
          try {
            const { project } = await api.post('/api/projects', { name: name.value.trim() || 'Untitled project', template: t.id, layout: layoutSplit.checked ? 'split' : 'single' });
            close();
            navigate(`/project/${project.id}`);
          } catch (ex) { err.textContent = ex.message; createBtn.disabled = false; }
        },
      },
      h('div', { class: 'tg-main' }, h('div', { class: 'tg-side' }, search, cats), grid),
      h('div', { class: 'tg-foot' },
        detail,
        h('div', { class: 'tg-options' }, h('label', {}, 'Project name', name), layoutBox, err,
          h('div', { class: 'row end' }, h('button', { type: 'button', class: 'btn', onclick: () => close() }, 'Cancel'), createBtn))));

      api.get('/api/projects/templates').then((d) => {
        data = d;
        category = d.templates.find((t) => t.id === chosen)?.category || 'general';
        drawCats(); drawGrid(); drawDetail();
      }).catch((ex) => { err.textContent = ex.message; });
      return form;
    }, { size: 'xl' });
  }

  async function create(template) {
    try {
      const { project } = await api.post('/api/projects', { name: 'Untitled project', template });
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
        const { project, imported } = await api.upload(`/api/projects/import?name=${encodeURIComponent(name)}`, file, 'POST');
        if (imported) toast(`Imported with ${imported.comments} comment${imported.comments === 1 ? '' : 's'} and ${imported.snapshots} saved version${imported.snapshots === 1 ? '' : 's'}`, 'success', 5000);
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
    { label: 'From a template…', icon: 'file', onClick: () => templateGallery() },
    { label: 'Blank project', icon: 'file-plus', onClick: () => create('blank') },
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
