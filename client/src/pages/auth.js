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
    email: h('input', { name: 'email', type: 'email', autocomplete: 'email', required: true, value: new URLSearchParams(location.search).get('email') || '' }),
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
  h('label', {}, h('span', { class: 'label-row' }, 'Password', isLogin && h('a', { href: '/forgot', 'data-link': true, class: 'small' }, 'Forgot password?')),
    fields.password, !isLogin && h('span', { class: 'muted small' }, 'At least 8 characters')),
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

// ------------------------------------------------------------------ account emails

function card(root, ...content) {
  clear(root, h('div', { class: 'auth-page' }, h('div', { class: 'auth-card' },
    h('div', { class: 'auth-logo' }, h('a', { href: '/login', 'data-link': true }, h('img', { src: '/brand/rootex-logo.svg', alt: 'RooTeX' }))), ...content)));
}
const token = () => new URLSearchParams(location.search).get('token') || '';

export function renderForgot(root) {
  const email = h('input', { type: 'email', autocomplete: 'email', required: true, 'aria-label': 'Email' });
  const msg = h('div', { role: 'status' });
  const btn = h('button', { type: 'submit', class: 'btn primary block' }, 'Send me a reset link');
  card(root,
    h('p', { class: 'auth-lead' }, 'Forgot your password? Enter your email and we’ll send you a link to choose a new one.'),
    h('form', { class: 'stack', onsubmit: async (e) => {
      e.preventDefault();
      btn.disabled = true;
      try {
        const r = await api.post('/api/auth/forgot', { email: email.value });
        clear(msg, r.mail
          ? h('p', { class: 'notice ok' }, `If ${email.value} has an account, a reset link is on its way. It works for one hour; check your spam folder too.`)
          : h('p', { class: 'notice' }, 'This server doesn’t send email. Ask its administrator for a reset link (Server administration → Users → Reset link).'));
      } catch (err) { clear(msg, h('p', { class: 'form-error' }, err.message)); btn.disabled = false; }
    } }, h('label', {}, 'Email', email), msg, btn),
    h('p', { class: 'auth-switch' }, h('a', { href: '/login', 'data-link': true }, 'Back to sign in')));
  setTimeout(() => email.focus(), 0);
}

export function renderReset(root) {
  const pw = h('input', { type: 'password', autocomplete: 'new-password', required: true, minLength: 8, 'aria-label': 'New password' });
  const pw2 = h('input', { type: 'password', autocomplete: 'new-password', required: true, minLength: 8, 'aria-label': 'Repeat the new password' });
  const err = h('p', { class: 'form-error', role: 'alert' });
  const btn = h('button', { type: 'submit', class: 'btn primary block' }, 'Save the new password');
  card(root,
    h('p', { class: 'auth-lead' }, 'Choose a new password.'),
    h('form', { class: 'stack', onsubmit: async (e) => {
      e.preventDefault();
      err.textContent = '';
      if (pw.value !== pw2.value) { err.textContent = 'The two passwords are different.'; return; }
      btn.disabled = true;
      try {
        const { user } = await api.post('/api/auth/reset', { token: token(), password: pw.value });
        session.user = user;
        navigate('/', { replace: true });
      } catch (ex) { err.textContent = ex.message; btn.disabled = false; }
    } },
    h('label', {}, 'New password', pw, h('span', { class: 'muted small' }, 'At least 8 characters. You’ll be signed out everywhere else.')),
    h('label', {}, 'Repeat it', pw2), err, btn));
  setTimeout(() => pw.focus(), 0);
}

export async function renderVerify(root) {
  card(root, h('p', { class: 'auth-lead' }, 'Confirming your email…'));
  try {
    const { user } = await api.post('/api/auth/verify', { token: token() });
    session.user = user;
    navigate('/', { replace: true });
  } catch (err) {
    card(root, h('p', { class: 'form-error' }, err.message),
      h('p', { class: 'auth-switch' }, session.user ? h('a', { href: '/', 'data-link': true }, 'Send a new link') : h('a', { href: '/login', 'data-link': true }, 'Sign in')));
  }
}

/** Shown to signed-in accounts that haven't confirmed their address yet. */
export function renderUnverified(root) {
  const msg = h('div', { role: 'status' });
  const resend = h('button', { class: 'btn primary block', type: 'button', onclick: async () => {
    resend.disabled = true;
    try {
      const r = await api.post('/api/auth/resend-verification', {});
      if (r.alreadyVerified) { session.user.emailVerified = true; return navigate('/', { replace: true }); }
      clear(msg, h('p', { class: 'notice ok' }, 'Sent. Check your inbox (and spam folder).'));
    } catch (err) { clear(msg, h('p', { class: 'form-error' }, err.message)); }
    setTimeout(() => { resend.disabled = false; }, 30_000);
  } }, 'Send the link again');
  card(root,
    h('h2', { class: 'center' }, 'Check your inbox'),
    h('p', { class: 'auth-lead' }, `We sent a link to ${session.user.email}. Open it to confirm the address is yours, then you can start using RooTeX.`),
    msg, resend,
    h('p', { class: 'auth-switch' }, 'Wrong address? ', h('a', { href: '#', onclick: async (e) => { e.preventDefault(); await api.post('/api/auth/logout', {}); session.user = null; navigate('/register', { replace: true }); } }, 'Sign out and start again')));
}
