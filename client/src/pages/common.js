import { h, icon, avatar, menu, modal, toast } from '../dom.js';
import { api, session } from '../api.js';
import { navigate } from '../main.js';

export function userMenuButton() {
  const u = session.user;
  const btn = h('button', { class: 'user-btn', 'aria-label': 'Account menu' }, avatar(u, 28), h('span', { class: 'user-name' }, u.name));
  btn.addEventListener('click', () => menu(btn, [
    { label: 'Account settings', icon: 'settings', onClick: accountDialog },
    u.isAdmin && { label: 'Server administration', icon: 'shield', onClick: () => navigate('/admin') },
    { label: 'Download all my projects', icon: 'download', hint: 'a .zip with every project you can open', onClick: () => { location.href = '/api/projects/export-all.zip'; } },
    { label: 'About RooTeX & source code', icon: 'info', onClick: aboutDialog },
    '-',
    { label: 'Sign out', icon: 'logout', onClick: async () => { await api.post('/api/auth/logout'); session.user = null; navigate('/login'); } },
  ]));
  return btn;
}

export function topbar(...middle) {
  return h('header', { class: 'topbar' },
    h('a', { href: '/', 'data-link': true, class: 'brand', 'aria-label': 'RooTeX home' }, h('img', { src: '/brand/rootex-mark.svg', alt: '' }), h('img', { src: '/brand/rootex-wordmark.svg', class: 'brand-word', alt: 'RooTeX' })),
    h('div', { class: 'topbar-mid' }, ...middle),
    userMenuButton());
}

export function accountDialog() {
  const u = session.user;
  return modal('Account settings', (close) => {
    const name = h('input', { value: u.name, maxLength: 80 });
    const email = h('input', { type: 'email', value: u.desktopOwner ? '' : u.email, autocomplete: 'email', placeholder: 'you@example.org' });
    const cur = h('input', { type: 'password', autocomplete: 'current-password' });
    const next = h('input', { type: 'password', autocomplete: 'new-password', minLength: 8 });
    const err = h('p', { class: 'form-error' });
    return h('form', {
      class: 'stack',
      onsubmit: async (e) => {
        e.preventDefault();
        err.textContent = '';
        try {
          const body = { name: name.value };
          if (next.value) Object.assign(body, { currentPassword: cur.value, newPassword: next.value });
          if (u.desktopOwner && email.value.trim()) body.email = email.value.trim();
          session.user = (await api.patch('/api/auth/me', body)).user;
          toast('Account updated', 'success');
          close(true);
        } catch (ex) { err.textContent = ex.message; }
      },
    },
    !u.desktopOwner && h('p', { class: 'muted' }, u.email),
    h('label', {}, 'Display name', name),
    u.desktopOwner
      ? h('fieldset', {}, h('legend', {}, 'Sign in from other devices (optional)'),
        h('p', { class: 'muted small' }, 'In the app you are signed in automatically. To use RooTeX from a phone, a tablet or another computer on your network, choose an email and a password.'),
        h('label', {}, 'Email', email),
        h('label', {}, 'Password', next))
      : h('fieldset', {}, h('legend', {}, 'Change password (optional)'),
        h('label', {}, 'Current password', cur),
        h('label', {}, 'New password', next)),
    err,
    h('div', { class: 'row end' },
      h('button', { type: 'button', class: 'btn', onclick: () => close() }, 'Cancel'),
      h('button', { type: 'submit', class: 'btn primary' }, 'Save')));
  });
}

export { icon };

export async function aboutDialog() {
  let about = { version: '', sourceUrl: 'https://github.com/piergiuliofasciani/rootex' };
  try { about = await api.get('/api/about'); } catch { /* keep defaults */ }
  modal('About RooTeX', (close) => h('div', { class: 'stack about' },
    h('img', { src: '/brand/rootex-logo.svg', alt: 'RooTeX', class: 'about-logo' }),
    h('p', {}, `Version ${about.version}. RooTeX is free software: you can use, study, share and change it under the GNU Affero General Public License, version 3 or later.`),
    h('p', {}, 'The source code of this server is available here: ', h('a', { href: about.sourceUrl, target: '_blank', rel: 'noopener' }, about.sourceUrl)),
    h('p', { class: 'muted small' }, 'Spelling dictionaries, pdf.js, CodeMirror, Yjs and other components keep their own licences; see THIRD_PARTY_NOTICES.md in the source.'),
    h('div', { class: 'row end' }, h('button', { class: 'btn primary', onclick: () => close() }, 'Close'))));
}
