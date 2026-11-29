import { h, clear, icon, toast, confirmDialog, modal, avatar, timeAgo } from '../dom.js';
import { api, session } from '../api.js';
import { navigate } from '../main.js';
import { topbar } from './common.js';

export async function renderAdmin(root) {
  if (!session.user.isAdmin) return navigate('/', { replace: true });
  const settingsBox = h('section', { class: 'card' });
  const usersBox = h('section', { class: 'card' });
  const grammarBox = h('section', { class: 'card' });

  async function loadGrammar() {
    const g = await api.get('/api/admin/grammar');
    const radios = {};
    const opt = (value, title, desc) => {
      radios[value] = h('input', { type: 'radio', name: 'gmode', value, checked: g.mode === value });
      return h('label', { class: 'radio-card' }, radios[value], h('span', {}, h('strong', {}, title), h('span', { class: 'muted small' }, desc)));
    };
    const url = h('input', { value: g.mode === 'custom' ? g.url : (g.url || 'http://localhost:8081'), placeholder: 'http://localhost:8081', 'aria-label': 'LanguageTool address' });
    const urlRow = h('div', { class: 'stack' },
      h('label', {}, 'Address of your LanguageTool server', url),
      h('details', { class: 'muted small' }, h('summary', {}, 'How do I run one?'),
        h('p', {}, 'On a Mac with Homebrew:'), h('pre', { class: 'code-block' }, 'brew install languagetool\nlanguagetool-server --port 8081 --allow-origin'),
        h('p', {}, 'Or with Docker:'), h('pre', { class: 'code-block' }, 'docker run -d -p 8081:8010 erikvl87/languagetool'),
        h('p', {}, 'It needs about 1 GB of memory. Text never leaves your machine.')));
    const result = h('p', { class: 'small', role: 'status' });
    const options = [
      opt('off', 'Off', 'No grammar checking.'),
      opt('public', 'Public LanguageTool service', 'Free, no setup. Paragraphs being checked are sent to languagetool.org (LanguageTool GmbH, Germany), limited to 20 requests a minute for the whole server. Not for confidential drafts.'),
      opt('custom', 'My own LanguageTool server', 'Private and unlimited. Run it on this computer or your network.'),
    ];
    const sync = () => { urlRow.hidden = !radios.custom.checked; };
    Object.values(radios).forEach((r) => r.addEventListener('change', sync));
    sync();
    const mode = () => Object.keys(radios).find((k) => radios[k].checked);
    clear(grammarBox,
      h('h2', {}, 'Grammar and style checking'),
      h('p', { class: 'muted small' }, 'Spelling is checked in each browser and is always private. Grammar checking uses LanguageTool, which runs on a server.'),
      h('form', {
        class: 'stack', onsubmit: async (e) => {
          e.preventDefault();
          try { await api.put('/api/admin/grammar', { mode: mode(), url: url.value }); toast('Saved. Editors pick this up when they reopen a project.', 'success'); result.textContent = ''; } catch (err) { toast(err.message, 'error'); }
        },
      },
      options, urlRow, result,
      h('div', { class: 'row end' },
        h('button', { type: 'button', class: 'btn', onclick: async () => {
          result.textContent = 'Testing…';
          try {
            await api.put('/api/admin/grammar', { mode: mode(), url: url.value });
            const r = await api.post('/api/admin/grammar/test', {});
            result.textContent = `✓ Working: LanguageTool found ${r.matches} issue${r.matches === 1 ? '' : 's'} in “This are a test.”`;
          } catch (err) { result.textContent = `✗ ${err.message}`; }
        } }, 'Save and test'),
        h('button', { class: 'btn primary' }, 'Save'))));
  }

  async function loadSettings() {
    const s = await api.get('/api/admin/settings');
    const mode = h('select', {},
      h('option', { value: 'invite' }, 'Invitation only — people need a project invite to sign up'),
      h('option', { value: 'domain' }, 'Email domain — anyone with an allowed email domain'),
      h('option', { value: 'open' }, 'Open — anyone who can reach this server'));
    mode.value = s.signupMode;
    const domains = h('input', { value: s.signupDomains.join(', '), placeholder: 'e.g. university.edu, students.university.edu' });
    const domainRow = h('label', {}, 'Allowed domains (comma-separated)', domains);
    const sync = () => { domainRow.hidden = mode.value !== 'domain'; };
    mode.addEventListener('change', sync);
    sync();
    clear(settingsBox,
      h('h2', {}, 'Who can create an account'),
      h('form', {
        class: 'stack', onsubmit: async (e) => {
          e.preventDefault();
          try { await api.put('/api/admin/settings', { signupMode: mode.value, signupDomains: domains.value }); toast('Settings saved', 'success'); } catch (err) { toast(err.message, 'error'); }
        },
      }, h('label', {}, 'Sign-up mode', mode), domainRow, h('div', { class: 'row end' }, h('button', { class: 'btn primary' }, 'Save'))));
  }

  async function loadUsers() {
    const { users } = await api.get('/api/admin/users');
    clear(usersBox,
      h('div', { class: 'row between' }, h('h2', {}, `Users (${users.length})`),
        h('button', { class: 'btn', onclick: addUser }, icon('plus'), 'Add user')),
      h('div', { class: 'user-table' }, users.map((u) => h('div', { class: `user-row ${u.disabled ? 'disabled' : ''}` },
        avatar(u, 30),
        h('div', { class: 'grow' }, h('strong', {}, u.name), ' ', u.isAdmin && h('span', { class: 'role-pill role-owner' }, 'Admin'), u.disabled && h('span', { class: 'role-pill' }, 'Disabled'),
          h('div', { class: 'muted small' }, `${u.email} · joined ${timeAgo(u.createdAt)} · owns ${u.ownedProjects} project(s)`)),
        u.id !== session.user.id && h('div', { class: 'row' },
          h('button', { class: 'btn small', onclick: () => patch(u, { isAdmin: !u.isAdmin }) }, u.isAdmin ? 'Remove admin' : 'Make admin'),
          h('button', { class: 'btn small', onclick: () => patch(u, { disabled: !u.disabled }) }, u.disabled ? 'Enable' : 'Disable'),
          h('button', { class: 'btn small danger', onclick: () => del(u) }, 'Delete'))))));
  }

  async function patch(u, body) {
    try { await api.patch(`/api/admin/users/${u.id}`, body); loadUsers(); } catch (err) { toast(err.message, 'error'); }
  }
  async function del(u) {
    if (!(await confirmDialog('Delete user?', `${u.name} will be removed, along with the ${u.ownedProjects} project(s) they own. This cannot be undone.`, { okLabel: 'Delete user', danger: true }))) return;
    try { await api.del(`/api/admin/users/${u.id}`); loadUsers(); } catch (err) { toast(err.message, 'error'); }
  }
  function addUser() {
    modal('Add user', (close) => {
      const f = { name: h('input', { required: true }), email: h('input', { type: 'email', required: true }), password: h('input', { type: 'text', required: true, minLength: 8 }) };
      const err = h('p', { class: 'form-error' });
      return h('form', {
        class: 'stack', onsubmit: async (e) => {
          e.preventDefault();
          try {
            await api.post('/api/admin/users', { name: f.name.value, email: f.email.value, password: f.password.value });
            toast('User created. Share the temporary password with them privately.', 'success', 6000);
            close(); loadUsers();
          } catch (ex) { err.textContent = ex.message; }
        },
      }, h('label', {}, 'Name', f.name), h('label', {}, 'Email', f.email), h('label', {}, 'Temporary password', f.password),
      h('p', { class: 'muted small' }, 'They can change it under Account settings after signing in.'), err,
      h('div', { class: 'row end' }, h('button', { type: 'button', class: 'btn', onclick: () => close() }, 'Cancel'), h('button', { class: 'btn primary' }, 'Create')));
    });
  }

  clear(root, topbar(), h('main', { class: 'dashboard narrow' },
    h('a', { href: '/', 'data-link': true, class: 'back-link' }, icon('back'), 'Projects'),
    h('h1', {}, 'Server administration'),
    settingsBox, grammarBox, usersBox));
  document.title = 'Administration · RooTeX';
  try { await Promise.all([loadSettings(), loadGrammar(), loadUsers()]); } catch (err) { toast(err.message, 'error'); }
}
