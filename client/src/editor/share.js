// "Share" dialog: members and roles, email invitations, and share links.
import { h, clear, icon, modal, avatar, toast, confirmDialog, ROLE_LABELS } from '../dom.js';
import { api, session } from '../api.js';

const ROLE_HELP = {
  editor: 'Edit files, upload, compile',
  reviewer: 'Read, compile and chat (comments arrive in a later version)',
  viewer: 'Read, compile, download and chat',
};

function roleSelect(value, { includeOwner = false } = {}) {
  const sel = h('select', { 'aria-label': 'Access level' },
    ['editor', 'reviewer', 'viewer'].map((r) => h('option', { value: r }, ROLE_LABELS[r])),
    includeOwner && h('option', { value: 'owner' }, 'Make owner…'));
  sel.value = value;
  return sel;
}

function roleHelp(select) {
  const p = h('p', { class: 'muted small' });
  const sync = () => { p.textContent = `${ROLE_LABELS[select.value]}: ${ROLE_HELP[select.value]}`; };
  select.addEventListener('change', sync);
  sync();
  return p;
}

export function shareDialog(project) {
  const isOwner = project.role === 'owner';
  return modal(`Share “${project.name}”`, () => {
    const body = h('div', { class: 'stack share' });

    async function refresh() {
      const { members, invites, links } = await api.get(`/api/projects/${project.id}/members`);
      // In the desktop app, others reach RooTeX through this computer's network address.
      const desk = window.rootexDesktop ? await window.rootexDesktop.info().catch(() => null) : null;
      const base = desk?.shareUrl || location.origin;
      const deskPanel = desk && isOwner && h('div', { class: `desk-share ${desk.share ? 'on' : ''}` },
        desk.share
          ? [h('div', { class: 'grow' }, h('strong', {}, 'People on your network can join'),
            h('div', { class: 'muted small' }, 'Invite them below, then send them this address. RooTeX must stay open on this computer.'),
            h('code', {}, desk.shareUrl)),
          h('div', { class: 'row' },
            h('button', { class: 'btn small', type: 'button', onclick: async () => { await window.rootexDesktop.copy(desk.shareUrl); toast('Address copied', 'success'); } }, icon('copy', 14), 'Copy'),
            h('button', { class: 'btn small', type: 'button', onclick: async () => { await window.rootexDesktop.setSharing(false); } }, 'Stop sharing'))]
          : [h('div', { class: 'grow' }, h('strong', {}, 'RooTeX runs only on this computer'),
            h('div', { class: 'muted small' }, 'To write together, let people on the same Wi-Fi or network reach it.')),
          h('button', { class: 'btn small primary', type: 'button', onclick: async () => { await window.rootexDesktop.setSharing(true); } }, 'Share on my network')]);
      const inviteEmail = h('input', { type: 'email', placeholder: 'colleague@university.edu', required: true, 'aria-label': 'Email to invite' });
      const inviteRole = roleSelect('editor');
      const linkRole = roleSelect('viewer');

      clear(body,
        deskPanel,
        isOwner && h('form', {
          class: 'invite-row', onsubmit: async (e) => {
            e.preventDefault();
            try {
              const r = await api.post(`/api/projects/${project.id}/members`, { email: inviteEmail.value, role: inviteRole.value });
              toast(r.pending
                ? (r.emailed ? `Invitation emailed to ${inviteEmail.value}. The project appears when they sign up with that address.` : `Invitation saved. Tell ${inviteEmail.value} to sign up with that exact address.`)
                : (r.emailed ? 'Added and notified by email.' : 'Added. They can open the project now.'), 'success', 6000);
              refresh();
            } catch (err) { toast(err.message, 'error'); }
          },
        }, inviteEmail, inviteRole, h('button', { class: 'btn primary' }, 'Invite')),
        isOwner && roleHelp(inviteRole),

        h('h3', {}, 'People with access'),
        h('div', { class: 'member-list' },
          members.map((m) => {
            let control;
            if (isOwner && m.role !== 'owner') {
              const sel = roleSelect(m.role, { includeOwner: true });
              sel.addEventListener('change', async () => {
                if (sel.value === 'owner' && !(await confirmDialog('Transfer ownership?', `${m.name} will become the owner. You will become an editor and will no longer manage sharing.`, { okLabel: 'Transfer' }))) {
                  sel.value = m.role; return;
                }
                try { await api.patch(`/api/projects/${project.id}/members/${m.id}`, { role: sel.value }); toast('Access updated', 'success'); refresh(); } catch (err) { toast(err.message, 'error'); }
              });
              control = h('div', { class: 'row' }, sel,
                h('button', {
                  class: 'icon-btn', title: 'Remove access', 'aria-label': `Remove ${m.name}`,
                  onclick: async () => {
                    if (!(await confirmDialog('Remove access?', `${m.name} will immediately lose access to this project.`, { okLabel: 'Remove', danger: true }))) return;
                    try { await api.del(`/api/projects/${project.id}/members/${m.id}`); refresh(); } catch (err) { toast(err.message, 'error'); }
                  },
                }, icon('x')));
            } else {
              control = h('span', { class: `role-pill role-${m.role}` }, ROLE_LABELS[m.role]);
            }
            return h('div', { class: 'member' }, avatar(m, 30),
              h('div', { class: 'grow' }, h('div', {}, m.name, m.id === session.user.id ? ' (you)' : ''), h('div', { class: 'muted small' }, m.email === 'me@this.computer' ? 'on the computer running RooTeX' : m.email)),
              control);
          }),
          invites.map((inv) => h('div', { class: 'member pending' },
            h('span', { class: 'avatar ghost' }, '@'),
            h('div', { class: 'grow' }, h('div', {}, inv.email), h('div', { class: 'muted small' }, 'Invited — waiting for sign-up')),
            h('span', { class: `role-pill role-${inv.role}` }, ROLE_LABELS[inv.role]),
            h('button', {
              class: 'icon-btn', title: 'Cancel invitation', 'aria-label': `Cancel invitation for ${inv.email}`,
              onclick: async () => { await api.del(`/api/projects/${project.id}/invites/${inv.id}`); refresh(); },
            }, icon('x'))))),

        isOwner && h('h3', {}, 'Share links'),
        isOwner && h('p', { class: 'muted small' }, 'Anyone with an account on this server who opens the link joins with that access. Revoke a link at any time.'),
        isOwner && h('div', { class: 'link-list' },
          links.map((l) => {
            const url = `${base}/join/${l.token}`;
            return h('div', { class: 'share-link' },
              h('span', { class: `role-pill role-${l.role}` }, ROLE_LABELS[l.role]),
              h('input', { value: url, readOnly: true, onclick: (e) => e.target.select(), 'aria-label': 'Share link' }),
              h('button', { class: 'icon-btn', title: 'Copy link', 'aria-label': 'Copy link', onclick: async () => { await navigator.clipboard?.writeText(url); toast('Link copied', 'success'); } }, icon('copy')),
              h('button', { class: 'icon-btn', title: 'Revoke link', 'aria-label': 'Revoke link', onclick: async () => { await api.del(`/api/projects/${project.id}/links/${l.token}`); refresh(); } }, icon('trash')));
          }),
          h('div', { class: 'row' }, linkRole,
            h('button', { class: 'btn', onclick: async () => { await api.post(`/api/projects/${project.id}/links`, { role: linkRole.value }); refresh(); } }, icon('link'), 'Create link'))),
        !isOwner && h('p', { class: 'muted small' }, 'Only the owner can invite people or change access.'));
    }
    refresh().catch((err) => clear(body, h('p', { class: 'form-error' }, err.message)));
    return body;
  }, { wide: true });
}
