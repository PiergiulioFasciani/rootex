import { h, clear, icon, toast, confirmDialog, modal, avatar, timeAgo } from '../dom.js';
import { api, session } from '../api.js';
import { navigate } from '../main.js';
import { topbar } from './common.js';

export async function renderAdmin(root) {
  if (!session.user.isAdmin) return navigate('/', { replace: true });
  const settingsBox = h('section', { class: 'card' });
  const usersBox = h('section', { class: 'card' });
  const grammarBox = h('section', { class: 'card' });
  const mailBox = h('section', { class: 'card' });
  const backupBox = h('section', { class: 'card' });

  const mb = (n) => (n >= 1e9 ? `${(n / 1e9).toFixed(1)} GB` : n >= 1e6 ? `${(n / 1e6).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1e3))} kB`);
  async function loadBackups() {
    const b = await api.get('/api/admin/backups');
    const enabled = h('input', { type: 'checkbox', checked: b.enabled });
    enabled.addEventListener('change', async () => {
      try { await api.put('/api/admin/backups', { enabled: enabled.checked }); toast(enabled.checked ? 'Daily backups on' : 'Daily backups off', 'success'); } catch (err) { toast(err.message, 'error'); }
    });
    const now = h('button', { class: 'btn primary', type: 'button' }, icon('download', 14), 'Back up now');
    now.addEventListener('click', async () => {
      now.disabled = true;
      now.textContent = 'Backing up…';
      try { const r = await api.post('/api/admin/backups', {}); toast(`Backed up ${r.backup.projects} projects (${mb(r.backup.bytes)})`, 'success'); } catch (err) { toast(err.message, 'error'); }
      loadBackups();
    });
    const restoreHelp = b.desktop
      ? 'To go back to a backup: Help → Restore from a backup… in the RooTeX menu.'
      : ['To go back to a backup, stop RooTeX and run ', h('code', {}, 'npm run restore -- <name>'), ' (with Docker: ', h('code', {}, 'docker compose run --rm rootex npm run restore -- <name>'), '). What is there now is kept aside, not deleted.'];
    clear(backupBox,
      h('div', { class: 'row between' }, h('h2', {}, 'Backups'), now),
      h('label', { class: 'check' }, enabled, h('span', {}, 'Back up every day automatically ', h('span', { class: 'muted small' }, '(the database and every project’s files, comments and history; files that didn’t change are shared between backups, so each one only costs what changed)'))),
      h('p', { class: 'muted small' }, 'Backups go to ', h('code', {}, b.dir), '. Kept: every backup of the last week, then one a week for a month, then one a month for half a year.'),
      b.sameDisk && h('p', { class: 'warn-note small' }, icon('alert', 14), b.desktop
        ? ' These backups are on this computer. To survive losing the computer, also download one now and then, or copy RooTeX’s folder to another drive.'
        : ' These backups are on the same disk as the data. To survive a disk failure, set BACKUP_DIR to another disk, or download a backup now and then.'),
      b.backups.length
        ? h('table', { class: 'backup-table' },
          h('thead', {}, h('tr', {}, h('th', {}, 'When'), h('th', {}, 'Projects'), h('th', {}, 'Size'), h('th', {}, ''))),
          h('tbody', {}, b.backups.map((x) => h('tr', {},
            h('td', {}, new Date(x.createdAt).toLocaleString(), h('div', { class: 'muted small' }, `${x.name}${x.reason === 'manual' ? ' · made by hand' : ''}`)),
            h('td', {}, x.projects),
            h('td', {}, mb(x.bytes), h('div', { class: 'muted small' }, `${mb(x.newBytes)} new`)),
            h('td', {}, h('div', { class: 'row end' },
              h('a', { class: 'btn small', href: `/api/admin/backups/${x.name}/download` }, icon('download', 13), 'Download'),
              h('button', { class: 'icon-btn small', type: 'button', title: 'Delete this backup', 'aria-label': 'Delete this backup', onclick: async () => {
                if (!(await confirmDialog('Delete this backup?', `The backup from ${new Date(x.createdAt).toLocaleString()} will be removed.`, { okLabel: 'Delete', danger: true }))) return;
                try { await api.del(`/api/admin/backups/${x.name}`); loadBackups(); } catch (err) { toast(err.message, 'error'); }
              } }, icon('trash', 14))))))))
        : h('p', { class: 'muted' }, 'No backups yet. The first one is made a few minutes after RooTeX starts, or click “Back up now”.'),
      h('p', { class: 'muted small' }, restoreHelp));
  }

  async function loadMail() {
    const m = await api.get('/api/admin/mail');
    const radios = {};
    const opt = (value, title, desc) => {
      radios[value] = h('input', { type: 'radio', name: 'mailmode', value, checked: m.mode === value });
      return h('label', { class: 'radio-card' }, radios[value], h('span', {}, h('strong', {}, title), h('span', { class: 'muted small' }, desc)));
    };
    const f = {
      host: h('input', { value: m.host || '', placeholder: 'smtp.gmail.com' }),
      port: h('input', { type: 'number', value: m.port || 587 }),
      secure: h('input', { type: 'checkbox', checked: !!m.secure }),
      user: h('input', { value: m.user || '', autocomplete: 'off', placeholder: 'you@example.org' }),
      pass: h('input', { type: 'password', value: m.pass || '', autocomplete: 'new-password' }),
      from: h('input', { value: m.from || '', placeholder: 'RooTeX <you@example.org>' }),
    };
    const options = [
      opt('off', 'Off', 'No emails. Give people reset links yourself from the user list below.'),
      opt('smtp', 'Send through a mail server (SMTP)', 'Password resets, address confirmation and invitations by email.'),
      opt('outbox', 'Save emails to a folder (testing)', `Nothing is sent; each email is written to ${m.outbox}.`),
    ];
    const smtpBox = h('div', { class: 'stack' },
      h('div', { class: 'grid-2' }, h('label', {}, 'Server', f.host), h('label', {}, 'Port', f.port)),
      h('label', { class: 'te-check' }, f.secure, 'Use SSL/TLS from the start (port 465). Leave off for STARTTLS on 587.'),
      h('div', { class: 'grid-2' }, h('label', {}, 'Username', f.user), h('label', {}, 'Password', f.pass)),
      h('label', {}, 'Sender', f.from),
      h('details', { class: 'muted small' }, h('summary', {}, 'Using Gmail?'),
        h('p', {}, 'Server smtp.gmail.com, port 587, your Gmail address as username and an app password (Google Account → Security → App passwords), not your normal password.')));
    const result = h('p', { class: 'small', role: 'status' });
    const sync = () => { smtpBox.hidden = !radios.smtp.checked; };
    Object.values(radios).forEach((r) => r.addEventListener('change', sync));
    sync();
    const body = () => ({ mode: Object.keys(radios).find((k) => radios[k].checked), host: f.host.value, port: Number(f.port.value), secure: f.secure.checked, user: f.user.value, pass: f.pass.value, from: f.from.value });
    clear(mailBox,
      h('h2', {}, 'Email'),
      h('p', { class: 'muted small' }, `Used for password resets, confirming new accounts' addresses, and invitations.${m.publicUrl ? ` Links point to ${m.publicUrl}.` : ' Links use the address people reach this server at (set PUBLIC_URL to fix it).'}`),
      h('form', { class: 'stack', onsubmit: async (e) => {
        e.preventDefault();
        try { await api.put('/api/admin/mail', body()); toast('Saved', 'success'); result.textContent = ''; } catch (err) { toast(err.message, 'error'); }
      } }, ...options, smtpBox, result,
      h('div', { class: 'row end' },
        h('button', { type: 'button', class: 'btn', onclick: async () => {
          result.textContent = 'Sending…';
          try {
            await api.put('/api/admin/mail', body());
            const r = await api.post('/api/admin/mail/test', {});
            result.textContent = r.file ? `✓ Saved a test email to ${r.file}` : `✓ Sent a test email to ${r.to}. Check your inbox.`;
          } catch (err) { result.textContent = `✗ ${err.message}`; }
        } }, 'Save and send a test'),
        h('button', { class: 'btn primary' }, 'Save'))));
  }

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
          !u.verified && h('span', { class: 'role-pill', title: 'Has not confirmed the email address yet' }, 'Unconfirmed'),
          h('div', { class: 'muted small' }, `${u.email} · joined ${timeAgo(u.createdAt)} · owns ${u.ownedProjects} project(s)`)),
        u.id !== session.user.id && h('div', { class: 'row' },
          !u.verified && h('button', { class: 'btn small', title: 'Mark the address as confirmed', onclick: () => patch(u, { verified: true }) }, 'Confirm email'),
          h('button', { class: 'btn small', title: 'A one-time link to choose a new password, valid for 24 hours', onclick: () => resetLink(u) }, 'Reset link'),
          h('button', { class: 'btn small', onclick: () => patch(u, { isAdmin: !u.isAdmin }) }, u.isAdmin ? 'Remove admin' : 'Make admin'),
          h('button', { class: 'btn small', onclick: () => patch(u, { disabled: !u.disabled }) }, u.disabled ? 'Enable' : 'Disable'),
          h('button', { class: 'btn small danger', onclick: () => del(u) }, 'Delete'))))));
  }

  async function resetLink(u) {
    try {
      const { url } = await api.post(`/api/admin/users/${u.id}/reset-link`, {});
      const field = h('input', { value: url, readOnly: true, class: 'mono', onfocus: (e) => e.target.select() });
      modal(`Reset link for ${u.name}`, (close) => h('div', { class: 'stack' },
        h('p', {}, `Send this link to ${u.email} privately (a chat message is fine). It works once, for 24 hours, and lets them choose a new password.`),
        field,
        h('div', { class: 'row end' },
          h('button', { class: 'btn', onclick: () => close() }, 'Close'),
          h('button', { class: 'btn primary', onclick: async () => { await navigator.clipboard.writeText(url).catch(() => field.select()); toast('Link copied', 'success'); } }, 'Copy link'))));
    } catch (err) { toast(err.message, 'error'); }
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
    settingsBox, backupBox, mailBox, grammarBox, usersBox));
  document.title = 'Administration · RooTeX';
  try { await Promise.all([loadSettings(), loadBackups(), loadMail(), loadGrammar(), loadUsers()]); } catch (err) { toast(err.message, 'error'); }
}
