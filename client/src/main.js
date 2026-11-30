import { api, session } from './api.js';
import { renderAuth, renderForgot, renderReset, renderVerify, renderUnverified } from './pages/auth.js';
import { renderDashboard } from './pages/dashboard.js';
import { renderAdmin } from './pages/admin.js';
import { renderJoin } from './pages/join.js';
import { renderProject } from './editor/project.js';

const root = document.getElementById('app');
let cleanup = null;

const routes = [
  [/^\/login$/, () => renderAuth(root, 'login')],
  [/^\/register$/, () => renderAuth(root, 'register')],
  [/^\/forgot$/, () => renderForgot(root)],
  [/^\/reset$/, () => renderReset(root)],
  [/^\/verify$/, () => renderVerify(root)],
  [/^\/admin$/, () => renderAdmin(root), true],
  [/^\/join\/([\w-]+)$/, (m) => renderJoin(root, m[1]), true],
  [/^\/project\/([\w-]+)$/, (m) => renderProject(root, m[1]), true],
  [/^\/$/, () => renderDashboard(root), true],
];

export function navigate(path, { replace = false } = {}) {
  if (replace) history.replaceState({}, '', path);
  else history.pushState({}, '', path);
  route();
}

async function route() {
  if (cleanup) { try { cleanup(); } catch (e) { console.error(e); } cleanup = null; }
  document.querySelectorAll('.overlay, .menu-pop').forEach((el) => el.remove());
  const path = location.pathname;
  for (const [re, render, needsAuth] of routes) {
    const m = path.match(re);
    if (!m) continue;
    if (needsAuth && !session.user) {
      navigate(`/login?next=${encodeURIComponent(path + location.search)}`, { replace: true });
      return;
    }
    if (needsAuth && session.user.emailVerified === false) { cleanup = renderUnverified(root) || null; return; }
    cleanup = (await render(m)) || null;
    return;
  }
  navigate('/', { replace: true });
}

// Intercept same-origin <a data-link> clicks for client-side navigation.
document.addEventListener('click', (e) => {
  const a = e.target.closest('a[data-link]');
  if (!a || e.metaKey || e.ctrlKey || e.shiftKey || e.button !== 0) return;
  e.preventDefault();
  navigate(a.getAttribute('href'));
});
window.addEventListener('popstate', route);

(async () => {
  try { session.user = (await api.get('/api/auth/me')).user; } catch { session.user = null; }
  route();
})();
