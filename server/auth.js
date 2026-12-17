import crypto from 'node:crypto';
import { promisify } from 'node:util';
import express from 'express';
import { db, newId, now, getSetting, transaction } from './db.js';
import { config } from './config.js';
import { mailEnabled, createToken, consumeToken, sendMailQuietly, verifyMessage, resetMessage, baseUrl } from './mail.js';
import { HttpError, normalizeEmail, isValidEmail, parseCookies, userColor } from './util.js';

const scrypt = promisify(crypto.scrypt);
const COOKIE = 'rootex_session';

export async function hashPassword(password) {
  const salt = crypto.randomBytes(16);
  const key = await scrypt(password, salt, 64, { N: 16384, r: 8, p: 1 });
  return `scrypt$${salt.toString('base64')}$${key.toString('base64')}`;
}

export async function verifyPassword(password, stored) {
  const [scheme, saltB64, keyB64] = String(stored).split('$');
  if (scheme !== 'scrypt') return false;
  const expected = Buffer.from(keyB64, 'base64');
  const key = await scrypt(password, Buffer.from(saltB64, 'base64'), expected.length, { N: 16384, r: 8, p: 1 });
  return crypto.timingSafeEqual(key, expected);
}

const sha256 = (s) => crypto.createHash('sha256').update(s).digest('hex');

export function publicUser(u) {
  if (!u) return null;
  return { id: u.id, email: u.email, name: u.name, isAdmin: !!u.is_admin, color: userColor(u.id), emailVerified: !!u.email_verified_at || !mailEnabled(), desktopOwner: isDesktopOwner(u) };
}

function createSession(res, userId) {
  const token = crypto.randomBytes(32).toString('base64url');
  const expires = now() + config.sessionDays * 86400_000;
  db.prepare('INSERT INTO sessions (token_hash, user_id, created_at, expires_at) VALUES (?, ?, ?, ?)')
    .run(sha256(token), userId, now(), expires);
  res.cookie(COOKIE, token, {
    httpOnly: true,
    sameSite: 'lax',
    secure: config.secureCookies,
    expires: new Date(expires),
    path: '/',
  });
}

/** Resolve the user behind a raw Cookie header (used for HTTP and WebSocket upgrades). */
export function userFromCookieHeader(cookieHeader) {
  const token = parseCookies(cookieHeader)[COOKIE];
  if (!token) return null;
  const row = db.prepare(
    `SELECT u.* FROM sessions s JOIN users u ON u.id = s.user_id
     WHERE s.token_hash = ? AND s.expires_at > ? AND u.disabled = 0`
  ).get(sha256(token), now());
  return row || null;
}

export function attachUser(req, _res, next) {
  req.user = userFromCookieHeader(req.headers.cookie);
  next();
}

// With email on, a new account must confirm its address before using the app.
const unverified = (u) => !u.email_verified_at && mailEnabled();

export function requireUser(req, _res, next) {
  if (!req.user) return next(new HttpError(401, 'Please sign in.'));
  if (unverified(req.user)) return next(new HttpError(403, 'Please confirm your email address first (check your inbox).'));
  next();
}

export function requireAdmin(req, _res, next) {
  if (!req.user) return next(new HttpError(401, 'Please sign in.'));
  if (unverified(req.user)) return next(new HttpError(403, 'Please confirm your email address first.'));
  if (!req.user.is_admin) return next(new HttpError(403, 'Administrators only.'));
  next();
}

/**
 * CSRF defence: session cookies are SameSite=Lax, and every state-changing API call must
 * carry a custom header, which cross-site forms cannot set without a CORS preflight.
 */
export function csrfGuard(req, _res, next) {
  if (['GET', 'HEAD', 'OPTIONS'].includes(req.method)) return next();
  if (req.get('X-Rootex') !== '1') return next(new HttpError(403, 'Missing request header.'));
  next();
}

// Very small in-memory limiter for login attempts.
const attempts = new Map();
function rateLimit(key, max = 10, windowMs = 15 * 60_000) {
  const t = now();
  const entry = attempts.get(key) || { count: 0, reset: t + windowMs };
  if (t > entry.reset) { entry.count = 0; entry.reset = t + windowMs; }
  entry.count += 1;
  attempts.set(key, entry);
  if (entry.count > max) throw new HttpError(429, 'Too many attempts. Try again in a few minutes.');
}

export function signupAllowed(email) {
  const userCount = db.prepare('SELECT COUNT(*) AS n FROM users').get().n;
  if (userCount === 0) return { ok: true, firstUser: true };
  const mode = getSetting('signup_mode', 'invite');
  if (mode === 'open') return { ok: true };
  const invited = db.prepare('SELECT 1 FROM project_invites WHERE email = ?').get(email);
  if (invited) return { ok: true };
  if (mode === 'domain') {
    const domains = getSetting('signup_domains', []);
    const domain = email.split('@')[1];
    if (domains.some((d) => domain === d || domain.endsWith('.' + d))) return { ok: true };
    return { ok: false, reason: `Sign-up is limited to: ${domains.join(', ') || '(no domains configured)'}.` };
  }
  return { ok: false, reason: 'Sign-up is by invitation only. Ask a project owner to invite your email.' };
}

/** Turn pending email invitations into memberships once that email has an account. */
export function claimInvites(user) {
  if (unverified(user)) return; // only a proven address can take up the invitations sent to it
  const invites = db.prepare('SELECT * FROM project_invites WHERE email = ?').all(user.email);
  transaction(() => {
    for (const inv of invites) {
      db.prepare(
        `INSERT INTO project_members (project_id, user_id, role, added_at) VALUES (?, ?, ?, ?)
         ON CONFLICT(project_id, user_id) DO NOTHING`
      ).run(inv.project_id, user.id, inv.role, now());
      db.prepare('DELETE FROM project_invites WHERE id = ?').run(inv.id);
    }
  });
}

export async function createUser({ email, name, password, isAdmin = false }) {
  const id = newId();
  db.prepare(
    'INSERT INTO users (id, email, name, password_hash, is_admin, created_at) VALUES (?, ?, ?, ?, ?, ?)'
  ).run(id, email, name, await hashPassword(password), isAdmin ? 1 : 0, now());
  // The first account (the admin) and accounts made while email is off count as verified.
  if (isAdmin || !mailEnabled()) db.prepare('UPDATE users SET email_verified_at = ? WHERE id = ?').run(now(), id);
  const user = db.prepare('SELECT * FROM users WHERE id = ?').get(id);
  claimInvites(user);
  return user;
}

function validateCredentials({ email, name, password }, { requireName = true } = {}) {
  if (!isValidEmail(email)) throw new HttpError(400, 'Please enter a valid email address.');
  if (requireName && (!name || name.length > 80)) throw new HttpError(400, 'Please enter your name (max 80 characters).');
  if (typeof password !== 'string' || password.length < 8) throw new HttpError(400, 'Password must be at least 8 characters.');
}

/** The account the desktop app made for the computer's owner (no password chosen yet, placeholder email). */
export const DESKTOP_EMAIL = 'me@this.computer';
function isDesktopOwner(u) { return config.desktop && !!u.is_admin && u.email === DESKTOP_EMAIL; }

export const authRouter = express.Router();

authRouter.get('/config', (_req, res) => {
  const userCount = db.prepare('SELECT COUNT(*) AS n FROM users').get().n;
  res.json({ firstRun: userCount === 0, signupMode: getSetting('signup_mode', 'invite'), sourceUrl: config.sourceUrl, version: config.version });
});

// Desktop app: the app's own window signs in as the computer's owner with a secret that only
// the app knows (it changes every time the app starts). Only from this computer.
authRouter.get('/desktop', async (req, res) => {
  const token = String(req.query.token || '');
  const local = ['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(req.socket.remoteAddress);
  const ok = config.desktopToken && local && token.length === config.desktopToken.length
    && crypto.timingSafeEqual(Buffer.from(token), Buffer.from(config.desktopToken));
  if (!ok) throw new HttpError(403, 'Not allowed.');
  let user = db.prepare('SELECT * FROM users WHERE is_admin = 1 ORDER BY created_at LIMIT 1').get();
  if (!user) {
    const name = String(req.query.name || '').trim().slice(0, 80) || 'Me';
    user = await createUser({ email: DESKTOP_EMAIL, name, password: crypto.randomBytes(24).toString('base64url'), isAdmin: true });
  }
  createSession(res, user.id);
  const next = String(req.query.next || '/');
  res.redirect(next.startsWith('/') && !next.startsWith('//') ? next : '/');
});

authRouter.post('/register', async (req, res) => {
  const email = normalizeEmail(req.body.email);
  const name = String(req.body.name || '').trim();
  const password = req.body.password;
  validateCredentials({ email, name, password });
  rateLimit(`register:${req.ip}`, 20);
  const allowed = signupAllowed(email);
  if (!allowed.ok) throw new HttpError(403, allowed.reason);
  if (db.prepare('SELECT 1 FROM users WHERE email = ?').get(email)) {
    throw new HttpError(409, 'An account with this email already exists.');
  }
  const user = await createUser({ email, name, password, isAdmin: !!allowed.firstUser });
  createSession(res, user.id);
  if (unverified(user)) await sendVerification(req, user);
  res.json({ user: publicUser(user) });
});

authRouter.post('/login', async (req, res) => {
  const email = normalizeEmail(req.body.email);
  rateLimit(`login:${req.ip}:${email}`);
  const user = db.prepare('SELECT * FROM users WHERE email = ?').get(email);
  const ok = user && !user.disabled && (await verifyPassword(String(req.body.password || ''), user.password_hash));
  if (!ok) throw new HttpError(401, 'Wrong email or password.');
  attempts.delete(`login:${req.ip}:${email}`);
  claimInvites(user);
  createSession(res, user.id);
  res.json({ user: publicUser(user) });
});

authRouter.post('/logout', (req, res) => {
  const token = parseCookies(req.headers.cookie)[COOKIE];
  if (token) db.prepare('DELETE FROM sessions WHERE token_hash = ?').run(sha256(token));
  res.clearCookie(COOKIE, { path: '/' });
  res.json({ ok: true });
});

authRouter.get('/me', (req, res) => {
  res.json({ user: publicUser(req.user) });
});

authRouter.patch('/me', requireUser, async (req, res) => {
  const { name, currentPassword, newPassword, email } = req.body;
  const owner = isDesktopOwner(req.user);
  // The desktop owner sets a real email and a password the first time they want to sign in
  // from another device; until then they have neither.
  if (owner && email !== undefined && normalizeEmail(email) !== req.user.email) {
    const e = normalizeEmail(email);
    if (!isValidEmail(e)) throw new HttpError(400, 'Please enter a valid email address.');
    if (db.prepare('SELECT 1 FROM users WHERE email = ? AND id != ?').get(e, req.user.id)) throw new HttpError(409, 'Another account already uses this email.');
    if (newPassword === undefined) throw new HttpError(400, 'Choose a password too, so you can sign in with this email.');
    db.prepare('UPDATE users SET email = ? WHERE id = ?').run(e, req.user.id);
  }
  if (name !== undefined) {
    const n = String(name).trim();
    if (!n || n.length > 80) throw new HttpError(400, 'Name must be 1–80 characters.');
    db.prepare('UPDATE users SET name = ? WHERE id = ?').run(n, req.user.id);
  }
  if (newPassword !== undefined) {
    if (!owner && !(await verifyPassword(String(currentPassword || ''), req.user.password_hash))) {
      throw new HttpError(400, 'Current password is incorrect.');
    }
    if (String(newPassword).length < 8) throw new HttpError(400, 'Password must be at least 8 characters.');
    db.prepare('UPDATE users SET password_hash = ? WHERE id = ?').run(await hashPassword(newPassword), req.user.id);
    // Sign out every other session.
    const token = parseCookies(req.headers.cookie)[COOKIE];
    db.prepare('DELETE FROM sessions WHERE user_id = ? AND token_hash != ?').run(req.user.id, sha256(token));
  }
  res.json({ user: publicUser(db.prepare('SELECT * FROM users WHERE id = ?').get(req.user.id)) });
});

async function sendVerification(req, user) {
  const token = createToken(user.id, 'verify', 3 * 86400_000);
  return sendMailQuietly(verifyMessage(user, `${baseUrl(req)}/verify?token=${token}`));
}

authRouter.post('/resend-verification', async (req, res) => {
  if (!req.user) throw new HttpError(401, 'Please sign in.');
  if (!unverified(req.user)) return res.json({ ok: true, alreadyVerified: true });
  rateLimit(`verify:${req.user.id}`, 5, 60 * 60_000);
  const r = await sendVerification(req, req.user);
  if (!r.sent) throw new HttpError(502, 'The email could not be sent. Ask the administrator to check the mail settings.');
  res.json({ ok: true });
});

authRouter.post('/verify', (req, res) => {
  const userId = consumeToken(req.body.token, 'verify');
  db.prepare('UPDATE users SET email_verified_at = COALESCE(email_verified_at, ?) WHERE id = ?').run(now(), userId);
  const user = db.prepare('SELECT * FROM users WHERE id = ?').get(userId);
  claimInvites(user);
  if (!req.user || req.user.id !== userId) createSession(res, userId);
  res.json({ user: publicUser(user) });
});

// Forgotten password: always answer the same way, so the form can't reveal who has an account.
authRouter.post('/forgot', async (req, res) => {
  const email = normalizeEmail(req.body.email);
  if (!isValidEmail(email)) throw new HttpError(400, 'Please enter a valid email address.');
  rateLimit(`forgot:${req.ip}`, 10, 60 * 60_000);
  rateLimit(`forgot:${email}`, 3, 60 * 60_000);
  const user = db.prepare('SELECT * FROM users WHERE email = ? AND disabled = 0').get(email);
  if (user && mailEnabled()) {
    const token = createToken(user.id, 'reset', 3600_000);
    await sendMailQuietly(resetMessage(user, `${baseUrl(req)}/reset?token=${token}`));
  }
  res.json({ ok: true, mail: mailEnabled() });
});

authRouter.post('/reset', async (req, res) => {
  const password = req.body.password;
  if (typeof password !== 'string' || password.length < 8) throw new HttpError(400, 'Password must be at least 8 characters.');
  const userId = consumeToken(req.body.token, 'reset');
  // Following the link proves the address too.
  db.prepare('UPDATE users SET password_hash = ?, email_verified_at = COALESCE(email_verified_at, ?) WHERE id = ?').run(await hashPassword(password), now(), userId);
  db.prepare('DELETE FROM sessions WHERE user_id = ?').run(userId);
  const user = db.prepare('SELECT * FROM users WHERE id = ?').get(userId);
  if (user.disabled) throw new HttpError(403, 'This account is disabled.');
  claimInvites(user);
  createSession(res, userId);
  res.json({ user: publicUser(user) });
});

/** A reset link an admin can hand over in person (works without email). */
export function adminResetLink(req, userId) {
  return `${baseUrl(req)}/reset?token=${createToken(userId, 'reset', 24 * 3600_000)}`;
}

export function purgeExpiredSessions() {
  db.prepare('DELETE FROM sessions WHERE expires_at < ?').run(now());
}
