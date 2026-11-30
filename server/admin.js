import fs from 'node:fs';
import express from 'express';
import { db, getSetting, setSetting } from './db.js';
import { requireAdmin, createUser, publicUser, adminResetLink } from './auth.js';
import { now } from './db.js';
import { HttpError, normalizeEmail, isValidEmail } from './util.js';
import { projectDir } from './storage.js';
import { closeRooms } from './collab.js';
import { closeProject } from './events.js';

export const adminRouter = express.Router();
adminRouter.use(requireAdmin);

adminRouter.get('/settings', (_req, res) => {
  res.json({ signupMode: getSetting('signup_mode', 'invite'), signupDomains: getSetting('signup_domains', []) });
});

adminRouter.put('/settings', (req, res) => {
  const { signupMode, signupDomains } = req.body;
  if (signupMode !== undefined) {
    if (!['open', 'invite', 'domain'].includes(signupMode)) throw new HttpError(400, 'Invalid sign-up mode.');
    setSetting('signup_mode', signupMode);
  }
  if (signupDomains !== undefined) {
    const list = (Array.isArray(signupDomains) ? signupDomains : String(signupDomains).split(/[\s,]+/))
      .map((d) => d.trim().toLowerCase().replace(/^@/, '')).filter(Boolean);
    setSetting('signup_domains', list);
  }
  res.json({ signupMode: getSetting('signup_mode', 'invite'), signupDomains: getSetting('signup_domains', []) });
});

adminRouter.get('/users', (_req, res) => {
  const users = db.prepare(
    `SELECT u.*, (SELECT COUNT(*) FROM projects p WHERE p.owner_id = u.id) AS owned
     FROM users u ORDER BY u.created_at`
  ).all();
  res.json({
    users: users.map((u) => ({ ...publicUser(u), verified: !!u.email_verified_at, disabled: !!u.disabled, createdAt: u.created_at, ownedProjects: u.owned })),
  });
});

adminRouter.post('/users', async (req, res) => {
  const email = normalizeEmail(req.body.email);
  const name = String(req.body.name || '').trim();
  const password = String(req.body.password || '');
  if (!isValidEmail(email)) throw new HttpError(400, 'Invalid email.');
  if (!name) throw new HttpError(400, 'Name is required.');
  if (password.length < 8) throw new HttpError(400, 'Temporary password must be at least 8 characters.');
  if (db.prepare('SELECT 1 FROM users WHERE email = ?').get(email)) throw new HttpError(409, 'That email already has an account.');
  const user = await createUser({ email, name, password, isAdmin: !!req.body.isAdmin });
  db.prepare('UPDATE users SET email_verified_at = COALESCE(email_verified_at, ?) WHERE id = ?').run(now(), user.id); // the admin vouches for it
  res.json({ user: publicUser(db.prepare('SELECT * FROM users WHERE id = ?').get(user.id)) });
});

adminRouter.patch('/users/:id', (req, res) => {
  const target = db.prepare('SELECT * FROM users WHERE id = ?').get(req.params.id);
  if (!target) throw new HttpError(404, 'User not found.');
  if (target.id === req.user.id && (req.body.isAdmin === false || req.body.disabled === true)) {
    throw new HttpError(400, 'You cannot remove your own admin rights or disable yourself.');
  }
  if (req.body.isAdmin !== undefined) db.prepare('UPDATE users SET is_admin = ? WHERE id = ?').run(req.body.isAdmin ? 1 : 0, target.id);
  if (req.body.verified === true) db.prepare('UPDATE users SET email_verified_at = COALESCE(email_verified_at, ?) WHERE id = ?').run(now(), target.id);
  if (req.body.disabled !== undefined) {
    db.prepare('UPDATE users SET disabled = ? WHERE id = ?').run(req.body.disabled ? 1 : 0, target.id);
    if (req.body.disabled) db.prepare('DELETE FROM sessions WHERE user_id = ?').run(target.id);
  }
  res.json({ ok: true });
});

// A one-time password-reset link, valid for a day, to hand over in person (works without email).
adminRouter.post('/users/:id/reset-link', (req, res) => {
  const target = db.prepare('SELECT * FROM users WHERE id = ?').get(req.params.id);
  if (!target) throw new HttpError(404, 'User not found.');
  res.json({ url: adminResetLink(req, target.id) });
});

adminRouter.delete('/users/:id', (req, res) => {
  if (req.params.id === req.user.id) throw new HttpError(400, 'You cannot delete your own account here.');
  const owned = db.prepare('SELECT id FROM projects WHERE owner_id = ?').all(req.params.id);
  for (const p of owned) {
    closeRooms(p.id, null, 'project deleted');
    closeProject(p.id);
    fs.rmSync(projectDir(p.id), { recursive: true, force: true });
  }
  db.prepare('DELETE FROM users WHERE id = ?').run(req.params.id); // cascades to projects/memberships
  res.json({ ok: true, deletedProjects: owned.length });
});
