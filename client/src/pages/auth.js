import { h, clear } from '../dom.js';
import { api, session } from '../api.js';
import { navigate } from '../main.js';

function nextUrl() {
  const n = new URLSearchParams(location.search).get('next');
  return n && n.startsWith('/') && !n.startsWith('//') ? n : '/';
}

export async function renderAuth(root, mode) {
  if (session.user) return navigate(nextUrl(), { replace: true });
  let cfg = { firstRun: false, signupMode: 'invite' };
  try { cfg = await api.get('/api/auth/config'); } catch { /* offline */ }
  if (cfg.firstRun) mode = 'register';
  const isLogin = mode === 'login';
  const error = h('p', { class: 'form-error', role: 'alert' });
  const fields = {
    name: h('input', { name: 'name', autocomplete: 'name', required: true, maxLength: 80 }),
    email: h('input', { name: 'email', type: 'email', autocomplete: 'email', required: true }),
    password: h('input', { name: 'password', type: 'password', autocomplete: isLogin ? 'current-password' : 'new-password', required: true, minLength: isLogin ? 1 : 8 }),
  };
  const submit = h('button', { type: 'submit', class: 'btn primary block' }, isLogin ? 'Sign in' : 'Create account');
  const qs = location.search;

  const form = h('form', {
    class: 'stack',
    onsubmit: async (e) => {
      e.preventDefault();
      error.textContent = '';
      submit.disabled = true;
      try {
        const body = { email: fields.email.value, password: fields.password.value };
        if (!isLogin) body.name = fields.name.value;
        const { user } = await api.post(`/api/auth/${isLogin ? 'login' : 'register'}`, body);
        session.user = user;
        navigate(nextUrl(), { replace: true });
      } catch (err) {
        error.textContent = err.message;
        submit.disabled = false;
      }
    },
  },
  !isLogin && h('label', {}, 'Your name', fields.name),
  h('label', {}, 'Email', fields.email),
  h('label', {}, 'Password', fields.password, !isLogin && h('span', { class: 'muted small' }, 'At least 8 characters')),
  error,
  submit);

  clear(root, h('div', { class: 'auth-page' },
    h('div', { class: 'auth-card' },
      h('div', { class: 'auth-logo' }, h('img', { src: '/brand/rootex-logo.svg', alt: 'RooTeX' })),
      cfg.firstRun
        ? h('p', { class: 'auth-lead' }, 'Welcome! Create the first account — it becomes the administrator of this server.')
        : h('p', { class: 'auth-lead' }, isLogin ? 'Write LaTeX together, in real time.' : 'Create your account to join projects.'),
      form,
      !cfg.firstRun && h('p', { class: 'auth-switch' },
        isLogin
          ? ['No account yet? ', h('a', { href: `/register${qs}`, 'data-link': true }, 'Create one')]
          : ['Already have an account? ', h('a', { href: `/login${qs}`, 'data-link': true }, 'Sign in')]),
      !isLogin && !cfg.firstRun && cfg.signupMode === 'invite' &&
        h('p', { class: 'muted small center' }, 'This server is invitation-only: use the email address a project owner invited.')),
    h('p', { class: 'auth-foot muted small' }, `RooTeX ${cfg.version || ''} · free software under the AGPL · `,
      h('a', { href: cfg.sourceUrl || 'https://github.com/piergiuliofasciani/rootex', target: '_blank', rel: 'noopener' }, 'source code'))));
  setTimeout(() => (isLogin ? fields.email : fields.name).focus(), 0);
}
