// Outgoing email: password resets, address verification and invitations.
// Modes: off (no email), smtp (a real mail server), outbox (write each email as a file in
// DATA_DIR/outbox — for testing and for servers without a mail account).
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import nodemailer from 'nodemailer';
import express from 'express';
import { config } from './config.js';
import { db, getSetting, setSetting, newId, now } from './db.js';
import { HttpError } from './util.js';
import { requireAdmin } from './auth.js';

export const OUTBOX = path.join(config.dataDir, 'outbox');

export function mailConfig() {
  const saved = getSetting('mail', null);
  if (saved) return saved;
  if (config.smtpUrl) {
    const u = new URL(config.smtpUrl);
    return {
      mode: 'smtp', host: u.hostname, port: Number(u.port) || (u.protocol === 'smtps:' ? 465 : 587), secure: u.protocol === 'smtps:',
      user: decodeURIComponent(u.username), pass: decodeURIComponent(u.password), from: config.mailFrom || decodeURIComponent(u.username),
    };
  }
  return { mode: 'off' };
}
export const mailEnabled = () => mailConfig().mode !== 'off';

let transport = null;
let transportKey = '';
function getTransport(cfg) {
  const key = JSON.stringify([cfg.host, cfg.port, cfg.secure, cfg.user, cfg.pass]);
  if (!transport || key !== transportKey) {
    transport = nodemailer.createTransport({
      host: cfg.host, port: Number(cfg.port) || 587, secure: !!cfg.secure,
      auth: cfg.user ? { user: cfg.user, pass: cfg.pass } : undefined,
      connectionTimeout: 15_000, greetingTimeout: 10_000, socketTimeout: 20_000,
    });
    transportKey = key;
  }
  return transport;
}

export async function sendMail({ to, subject, text, html }) {
  const cfg = mailConfig();
  if (cfg.mode === 'off') return { sent: false };
  const from = cfg.from ? (cfg.from.includes('<') ? cfg.from : `RooTeX <${cfg.from}>`) : 'RooTeX <rootex@localhost>';
  if (cfg.mode === 'outbox') {
    fs.mkdirSync(OUTBOX, { recursive: true });
    const file = path.join(OUTBOX, `${Date.now()}-${newId()}.json`);
    fs.writeFileSync(file, JSON.stringify({ from, to, subject, text, html, date: new Date().toISOString() }, null, 2));
    return { sent: true, file };
  }
  await getTransport(cfg).sendMail({ from, to, subject, text, html });
  return { sent: true };
}

/** Send without failing the request: the action still succeeds if the mail server is down. */
export function sendMailQuietly(message) {
  return sendMail(message).catch((err) => { console.error(`Email to ${message.to} failed: ${err.message}`); return { sent: false, error: err.message }; });
}

/** The address of this server as the user sees it (for links in emails). */
export function baseUrl(req) {
  if (config.publicUrl) return config.publicUrl;
  const proto = String(req.get('x-forwarded-proto') || req.protocol || 'http').split(',')[0].trim();
  const host = String(req.get('x-forwarded-host') || req.get('host') || 'localhost').split(',')[0].trim();
  return `${proto}://${host}`;
}

// ------------------------------------------------------------------ one-time tokens

const hashToken = (t) => crypto.createHash('sha256').update(t).digest('hex');

export function createToken(userId, kind, ttlMs) {
  const raw = crypto.randomBytes(32).toString('base64url');
  db.prepare('DELETE FROM tokens WHERE user_id = ? AND kind = ? AND used_at IS NULL').run(userId, kind); // one live token per purpose
  db.prepare('INSERT INTO tokens (id, user_id, kind, token_hash, expires_at, created_at) VALUES (?, ?, ?, ?, ?, ?)')
    .run(newId(), userId, kind, hashToken(raw), now() + ttlMs, now());
  return raw;
}

/** Returns the user id for a valid, unused token of this kind (and marks it used), or throws. */
export function consumeToken(raw, kind) {
  const row = db.prepare('SELECT * FROM tokens WHERE token_hash = ? AND kind = ?').get(hashToken(String(raw || '')), kind);
  if (!row || row.used_at || row.expires_at < now()) throw new HttpError(400, 'This link has expired or was already used. Ask for a new one.');
  db.prepare('UPDATE tokens SET used_at = ? WHERE id = ?').run(now(), row.id);
  return row.user_id;
}

// ------------------------------------------------------------------ messages

const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
function layout(title, paragraphs, button) {
  const text = [...paragraphs, button ? `${button.label}: ${button.url}` : '', '', '— RooTeX'].join('\n\n');
  const html = `<!doctype html><html><body style="margin:0;background:#f4f6f5;font-family:-apple-system,Segoe UI,Helvetica,Arial,sans-serif;color:#1d2420">
<div style="max-width:520px;margin:0 auto;padding:32px 20px">
<div style="font:700 20px Georgia,serif;color:#0e6b57;margin-bottom:18px">RooTeX</div>
<div style="background:#fff;border:1px solid #dde3e0;border-radius:12px;padding:26px">
<h1 style="font-size:19px;margin:0 0 14px">${esc(title)}</h1>
${paragraphs.map((p) => `<p style="font-size:15px;line-height:1.55;margin:0 0 14px">${esc(p)}</p>`).join('')}
${button ? `<p style="margin:22px 0 8px"><a href="${esc(button.url)}" style="display:inline-block;background:#0e6b57;color:#fff;text-decoration:none;font-weight:600;padding:11px 20px;border-radius:8px">${esc(button.label)}</a></p>
<p style="font-size:12px;color:#6b746f;word-break:break-all">${esc(button.url)}</p>` : ''}
</div></div></body></html>`;
  return { text, html };
}

export function resetMessage(user, url) {
  return { to: user.email, subject: 'Reset your RooTeX password', ...layout('Reset your password', [
    `Hi ${user.name}, someone (hopefully you) asked to reset the password of your RooTeX account.`,
    'The link works once, for one hour. If you didn’t ask for it, ignore this email: your password stays the same.',
  ], { label: 'Choose a new password', url }) };
}

export function verifyMessage(user, url) {
  return { to: user.email, subject: 'Confirm your email for RooTeX', ...layout('Confirm your email address', [
    `Hi ${user.name}, welcome to RooTeX. Confirm that this address is yours to start using your account.`,
    'The link works for three days.',
  ], { label: 'Confirm my email', url }) };
}

export function inviteMessage({ to, inviter, project, role, url, hasAccount }) {
  const what = { editor: 'edit', reviewer: 'review', viewer: 'read' }[role] || 'work on';
  return { to, subject: `${inviter} invited you to “${project}” on RooTeX`, ...layout(`Join “${project}”`, [
    `${inviter} invited you to ${what} “${project}”, a LaTeX project on RooTeX, where you can write and compile together in real time.`,
    hasAccount ? 'Open it with your RooTeX account.' : `Create your account with this email address (${to}) and the project will be waiting for you.`,
  ], { label: hasAccount ? 'Open the project' : 'Create my account', url }) };
}

export function commentMessage({ to, from, project, quote, body, url }) {
  return { to, subject: `${from} replied to a comment in “${project}”`, ...layout(`New reply in “${project}”`, [
    quote ? `On “${quote.length > 120 ? `${quote.slice(0, 120)}…` : quote}”:` : 'On a comment you took part in:',
    `${from}: ${body.length > 600 ? `${body.slice(0, 600)}…` : body}`,
  ], { label: 'Open the discussion', url }) };
}

// ------------------------------------------------------------------ admin settings

export const mailAdminRouter = express.Router();
mailAdminRouter.use(requireAdmin);

mailAdminRouter.get('/', (_req, res) => {
  const cfg = mailConfig();
  res.json({ ...cfg, pass: cfg.pass ? '••••••••' : '', publicUrl: config.publicUrl || null, outbox: OUTBOX });
});

mailAdminRouter.put('/', (req, res) => {
  const b = req.body || {};
  const mode = ['off', 'smtp', 'outbox'].includes(b.mode) ? b.mode : 'off';
  const prev = mailConfig();
  const next = { mode };
  if (mode === 'smtp') {
    if (!b.host) throw new HttpError(400, 'Enter the mail server (SMTP host).');
    Object.assign(next, {
      host: String(b.host).trim(), port: Number(b.port) || 587, secure: !!b.secure, user: String(b.user || '').trim(),
      pass: b.pass === '••••••••' ? prev.pass || '' : String(b.pass || ''), from: String(b.from || b.user || '').trim(),
    });
  }
  setSetting('mail', next);
  transport = null;
  res.json({ ok: true });
});

mailAdminRouter.post('/test', async (req, res) => {
  if (!mailEnabled()) throw new HttpError(400, 'Email is off.');
  try {
    const r = await sendMail({ to: req.user.email, subject: 'RooTeX test email', ...layout('It works', ['RooTeX can send email from this server.']) });
    res.json({ ok: true, to: req.user.email, file: r.file || null });
  } catch (err) {
    throw new HttpError(502, `Sending failed: ${err.message}`);
  }
});
