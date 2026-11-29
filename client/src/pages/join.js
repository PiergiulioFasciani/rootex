import { h, clear, ROLE_LABELS } from '../dom.js';
import { api } from '../api.js';
import { navigate } from '../main.js';
import { topbar } from './common.js';

export async function renderJoin(root, token) {
  const card = h('div', { class: 'auth-card' }, h('p', { class: 'muted' }, 'Checking invitation…'));
  clear(root, topbar(), h('div', { class: 'auth-page' }, card));
  try {
    const info = await api.get(`/api/join/${token}`);
    if (info.currentRole && ['owner', 'editor'].includes(info.currentRole)) return navigate(`/project/${info.project.id}`, { replace: true });
    clear(card,
      h('h2', {}, 'You have been invited'),
      h('p', {}, 'Join ', h('strong', {}, info.project.name), ' with access: ', h('span', { class: `role-pill role-${info.role}` }, ROLE_LABELS[info.role])),
      info.currentRole && h('p', { class: 'muted small' }, `You currently have "${ROLE_LABELS[info.currentRole]}" access. Links never lower your access.`),
      h('button', {
        class: 'btn primary block', onclick: async () => {
          const { projectId } = await api.post(`/api/join/${token}`);
          navigate(`/project/${projectId}`, { replace: true });
        },
      }, 'Join project'));
  } catch (err) {
    clear(card, h('h2', {}, 'Invitation unavailable'), h('p', {}, err.message), h('a', { href: '/', 'data-link': true }, 'Go to your projects'));
  }
}
