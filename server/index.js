import http from 'node:http';
import path from 'node:path';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import express from 'express';
import { WebSocketServer } from 'ws';
import { config } from './config.js';
import { themeList, themeSample } from './slides.js';
import { previewPath } from './fonts.js';
import { mailAdminRouter } from './mail.js';
import { db, now, getSetting, setSetting } from './db.js';
import { HttpError } from './util.js';
import { authRouter, attachUser, csrfGuard, userFromCookieHeader, purgeExpiredSessions, requireUser, requireAdmin } from './auth.js';
import { backupAdminRouter, startBackupSchedule } from './backup.js';
import { projectsRouter, joinRouter, getMembership } from './projects.js';
import { adminRouter } from './admin.js';
import { meRouter, grammarAdminRouter, grammarConfig } from './writing.js';
import { handleDocConnection, setDocChangeListener, saveAll, startHeartbeat } from './collab.js';
import { handleEventsConnection } from './events.js';
import { noteActivity, flushAllActivity } from './history.js';
import { cleanPath, absFile, isTextPath } from './storage.js';
import { hasRole } from './util.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const publicDir = path.join(here, '..', 'public');

const app = express();
app.disable('x-powered-by');
app.set('trust proxy', 'loopback, linklocal, uniquelocal');
app.use((_req, res, next) => {
  res.set('X-Content-Type-Options', 'nosniff');
  res.set('Referrer-Policy', 'same-origin');
  res.set('X-Frame-Options', 'SAMEORIGIN');
  next();
});
app.use(express.json({ limit: '2mb' }));
app.use(attachUser);
app.use('/api', csrfGuard);
app.use('/api/auth', authRouter);
app.use('/api/projects', projectsRouter);
app.use('/api/join', joinRouter);
app.use('/api/admin/grammar', grammarAdminRouter);
app.use('/api/admin/mail', mailAdminRouter);
app.use('/api/admin/backups', backupAdminRouter({ requireAdmin, db, saveAll, getSetting, setSetting }));
app.use('/api/admin', adminRouter);
app.use('/api/me', meRouter);
app.get('/api/grammar/status', (req, res) => {
  if (!req.user) return res.status(401).json({ error: 'Please sign in.' });
  const { enabled, mode } = grammarConfig();
  res.json({ enabled, mode });
});
app.get('/api/health', (_req, res) => res.json({ ok: true, version: config.version }));
app.get('/api/fonts/:id/preview', (req, res) => {
  const file = previewPath(String(req.params.id));
  if (!file) return res.status(404).end();
  res.set('Cache-Control', 'public, max-age=604800');
  res.type(file.endsWith('.ttf') ? 'font/ttf' : 'font/otf').sendFile(file);
});
app.get('/api/beamer/themes', requireUser, async (_req, res) => res.json(await themeList()));
app.get('/api/beamer/sample', requireUser, async (req, res) => {
  const file = await themeSample(String(req.query.theme), String(req.query.color || 'default'));
  res.set('Cache-Control', 'private, max-age=604800');
  res.type('application/pdf').sendFile(file);
});
app.get('/api/about', (_req, res) => res.json({ name: 'RooTeX', version: config.version, license: 'AGPL-3.0-or-later', sourceUrl: config.sourceUrl }));
app.use('/api', (_req, _res, next) => next(new HttpError(404, 'Not found.')));

app.use(express.static(publicDir, { index: false, maxAge: '1h' }));
// Single-page app: every other route serves the client shell.
app.get('/{*splat}', (_req, res) => {
  const index = path.join(publicDir, 'index.html');
  if (!fs.existsSync(index)) return res.status(500).send('Client not built. Run "npm run build".');
  res.set('Cache-Control', 'no-cache').sendFile(index);
});

app.use((err, _req, res, _next) => {
  const status = err.status || err.statusCode || 500;
  if (status >= 500) console.error(err);
  const message = status >= 500 && !(err instanceof HttpError) ? 'Something went wrong on the server.' : err.message;
  res.status(status).json({ error: message });
});

// ---------------------------------------------------------------------------- WebSockets

const server = http.createServer(app);
const wss = new WebSocketServer({ noServer: true, maxPayload: 32 * 1024 * 1024 });
startHeartbeat(wss);

function reject(socket, code, message) {
  socket.write(`HTTP/1.1 ${code} ${message}\r\nConnection: close\r\n\r\n`);
  socket.destroy();
}

server.on('upgrade', (req, socket, head) => {
  try {
    // Block cross-site WebSocket hijacking: browsers always send Origin on WS upgrades.
    // Tunnels and reverse proxies may rewrite Host but report the public one in
    // X-Forwarded-Host (a header a malicious web page cannot set on a WebSocket).
    const origin = req.headers.origin;
    const hosts = [req.headers.host, ...String(req.headers['x-forwarded-host'] || '').split(',').map((s) => s.trim())];
    if (origin && !hosts.includes(new URL(origin).host)) return reject(socket, 403, 'Forbidden');

    const user = userFromCookieHeader(req.headers.cookie);
    if (!user) return reject(socket, 401, 'Unauthorized');
    const url = new URL(req.url, 'http://x');
    const parts = url.pathname.split('/').filter(Boolean); // ws, kind, projectId, ...rest
    if (parts[0] !== 'ws') return reject(socket, 404, 'Not Found');
    const projectId = parts[2];
    const ctx = projectId && getMembership(projectId, user.id);
    if (!ctx) return reject(socket, 403, 'Forbidden');

    if (parts[1] === 'events') {
      wss.handleUpgrade(req, socket, head, (ws) => handleEventsConnection(ws, { projectId, user, role: ctx.role }));
    } else if (parts[1] === 'doc') {
      const filePath = cleanPath(decodeURIComponent(parts.slice(3).join('/')));
      if (!isTextPath(filePath) || !fs.existsSync(absFile(projectId, filePath))) return reject(socket, 404, 'Not Found');
      const access = hasRole(ctx.role, 'editor') ? 'edit' : ctx.role === 'reviewer' ? 'suggest' : 'read';
      wss.handleUpgrade(req, socket, head, (ws) => handleDocConnection(ws, { projectId, filePath, user, access }));
    } else {
      reject(socket, 404, 'Not Found');
    }
  } catch (err) {
    console.error('[ws] upgrade failed:', err.message);
    reject(socket, 400, 'Bad Request');
  }
});

// Bump a project's "last modified" time while people type (at most every 30s per project).
const lastTouched = new Map();
setDocChangeListener((projectId, _path, userId) => {
  noteActivity(projectId, userId);
  const t = now();
  if (t - (lastTouched.get(projectId) || 0) < 30_000) return;
  lastTouched.set(projectId, t);
  db.prepare('UPDATE projects SET updated_at = ? WHERE id = ?').run(t, projectId);
});

setInterval(purgeExpiredSessions, 3600_000).unref();

function shutdown() {
  console.log('Saving open documents and shutting down…');
  saveAll();
  flushAllActivity();
  try { fs.rmSync(path.join(config.dataDir, 'server.pid'), { force: true }); } catch { /* fine */ }
  server.close();
  for (const ws of wss.clients) ws.terminate();
  setTimeout(() => process.exit(0), 300).unref();
}
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
// Inside the desktop app the server runs as a child of the app, which asks it to stop politely.
process.parentPort?.on('message', (e) => { if (e.data?.type === 'shutdown') shutdown(); });

server.on('error', (err) => {
  if (process.parentPort) { process.parentPort.postMessage({ type: 'error', code: err.code, message: err.message }); process.exit(1); }
  throw err;
});
server.listen(config.port, config.host, () => {
  // so that `npm run restore` can tell RooTeX is running on this data folder
  try { fs.writeFileSync(path.join(config.dataDir, 'server.pid'), String(process.pid)); } catch { /* not fatal */ }
  startBackupSchedule({ db, saveAll, getSetting });
  console.log(`RooTeX is running at http://localhost:${config.port}  (data: ${config.dataDir}, sandbox: ${config.sandbox})`);
  process.parentPort?.postMessage({ type: 'ready', port: server.address().port });
});
