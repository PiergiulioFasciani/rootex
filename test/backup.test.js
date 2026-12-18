// Data safety: backups (with hard links between them), restoring, project archives for moving
// a project to another server, and "download all my projects".
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawn } from 'node:child_process';
import AdmZip from 'adm-zip';

const PORT = 4100 + Math.floor(Math.random() * 90);
const BASE = `http://127.0.0.1:${PORT}`;
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'rootex-backup-'));
const dataDir = path.join(tmp, 'data');
const backupDir = path.join(tmp, 'backups');
let server;

async function start() {
  server = spawn(process.execPath, ['--disable-warning=ExperimentalWarning', 'server/index.js'], {
    env: { ...process.env, PORT: String(PORT), HOST: '127.0.0.1', DATA_DIR: dataDir, BACKUP_DIR: backupDir },
    stdio: 'ignore',
  });
  for (let i = 0; i < 80; i++) {
    try { await fetch(`${BASE}/api/auth/config`); return; } catch { await new Promise((r) => setTimeout(r, 100)); }
  }
  throw new Error('server did not start');
}
async function stop() {
  if (!server) return;
  const exited = new Promise((r) => server.once('exit', r));
  server.kill('SIGTERM');
  await exited;
  server = null;
}

before(start);
after(async () => { await stop(); fs.rmSync(tmp, { recursive: true, force: true }); });

let cookie = '';
async function call(method, url, body, { raw = false } = {}) {
  const isBuf = Buffer.isBuffer(body);
  const res = await fetch(BASE + url, {
    method, headers: { ...(isBuf ? {} : { 'Content-Type': 'application/json' }), 'X-Rootex': '1', cookie },
    body: isBuf ? body : body ? JSON.stringify(body) : undefined,
  });
  const set = res.headers.get('set-cookie');
  if (set) cookie = set.split(';')[0];
  if (raw) return { status: res.status, buf: Buffer.from(await res.arrayBuffer()), headers: res.headers };
  const text = await res.text();
  let data = text;
  try { data = JSON.parse(text); } catch { /* not JSON */ }
  return { status: res.status, data };
}

const MAIN = '\\documentclass{article}\n\\begin{document}\nHello world, this sentence has a comment.\n\\end{document}\n';
const DRAFT = '\\documentclass{article}\n\\begin{document}\nAn early draft.\n\\end{document}\n';
const sha = (s) => crypto.createHash('sha256').update(s).digest('hex');
let projectId;

test('a project archive from another server brings files, settings, comments and history', async () => {
  assert.equal((await call('POST', '/api/auth/register', { name: 'Marco Rossi', email: 'marco@example.org', password: 'password123' })).status, 200);
  const zip = new AdmZip();
  const from = MAIN.indexOf('this sentence');
  zip.addFile('rootex.json', Buffer.from(JSON.stringify({
    format: 'rootex-project', version: 1,
    project: { name: 'Moved paper', mainFile: 'main.tex', engine: 'xelatex' },
    comments: [{ path: 'main.tex', from, to: from + 13, quote: 'this sentence', createdAt: 1700000000000, author: { name: 'Giulia Bianchi', email: 'giulia@example.org' },
      messages: [{ author: { name: 'Giulia Bianchi', email: 'giulia@example.org' }, body: 'Is this clear?', createdAt: 1700000000000 }] }],
    history: [{ createdAt: 1690000000000, kind: 'manual', label: 'First draft', manifest: { 'main.tex': sha(DRAFT) } }],
  })));
  zip.addFile('files/main.tex', Buffer.from(MAIN));
  zip.addFile(`history/${sha(DRAFT)}`, Buffer.from(DRAFT));
  const r = await call('POST', '/api/projects/import?name=ignored', zip.toBuffer());
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.deepEqual(r.data.imported, { snapshots: 1, comments: 1 });
  projectId = r.data.project.id;
  const p = (await call('GET', `/api/projects/${projectId}`)).data.project;
  assert.equal(p.name, 'Moved paper');
  assert.equal(p.engine, 'xelatex');
  const threads = (await call('GET', `/api/projects/${projectId}/comments`)).data.threads;
  assert.equal(threads.length, 1);
  assert.equal(threads[0].messages[0].body, 'Giulia Bianchi: Is this clear?', 'unknown people are credited by name');
  const history = (await call('GET', `/api/projects/${projectId}/history`)).data;
  const labels = (history.snapshots || history).map((s) => s.label);
  assert.ok(labels.includes('First draft'));

  // …and out again, with the comment still on the same words
  const out = await call('GET', `/api/projects/${projectId}/archive.zip`, null, { raw: true });
  assert.equal(out.status, 200);
  const back = new AdmZip(out.buf);
  const manifest = JSON.parse(back.getEntry('rootex.json').getData().toString());
  assert.equal(manifest.project.engine, 'xelatex');
  assert.equal(MAIN.slice(manifest.comments[0].from, manifest.comments[0].to), 'this sentence');
  assert.ok(manifest.history.some((s) => s.label === 'First draft'));
  assert.equal(back.getEntry(`history/${sha(DRAFT)}`).getData().toString(), DRAFT);
  assert.equal(back.getEntry('files/main.tex').getData().toString(), MAIN);
});

test('download all my projects', async () => {
  await call('POST', '/api/projects', { name: 'Second', template: 'blank' });
  const r = await call('GET', '/api/projects/export-all.zip', null, { raw: true });
  const names = new AdmZip(r.buf).getEntries().map((e) => e.entryName);
  assert.ok(names.includes('README.txt'));
  assert.ok(names.includes('Moved paper/rootex.json'));
  assert.ok(names.includes('Moved paper/files/main.tex'));
  assert.ok(names.some((n) => n.startsWith('Second/files/')));
});

test('backups: made on demand, unchanged files shared, downloadable, restorable', async () => {
  let r = await call('POST', '/api/admin/backups', {});
  assert.equal(r.status, 200, JSON.stringify(r.data));
  const first = r.data.backup;
  assert.ok(first.projects >= 2);
  assert.ok(fs.existsSync(path.join(backupDir, first.name, 'rootex.db')));
  await new Promise((res) => setTimeout(res, 1100)); // names are per second
  r = await call('POST', '/api/admin/backups', {});
  const second = r.data.backup;
  assert.equal(r.data.backups.length, 2);
  const f1 = path.join(backupDir, first.name, 'projects', projectId, 'files', 'main.tex');
  const f2 = path.join(backupDir, second.name, 'projects', projectId, 'files', 'main.tex');
  assert.equal(fs.statSync(f1).ino, fs.statSync(f2).ino, 'an unchanged file is shared, not copied again');
  assert.ok(second.newBytes < second.bytes);

  const dl = await call('GET', `/api/admin/backups/${second.name}/download`, null, { raw: true });
  const entries = new AdmZip(dl.buf).getEntries().map((e) => e.entryName);
  assert.ok(entries.includes(`rootex-backup-${second.name}/manifest.json`));
  assert.ok(entries.includes(`rootex-backup-${second.name}/rootex.db`));

  // lose the project, then restore the backup with the server stopped
  assert.equal((await call('DELETE', `/api/projects/${projectId}`)).status, 200);
  const { restoreBackup } = await import('../server/backup.js');
  assert.throws(() => restoreBackup(path.join(backupDir, second.name), dataDir), /Stop RooTeX first/);
  await stop();
  const { movedAside } = restoreBackup(path.join(backupDir, second.name), dataDir);
  assert.ok(fs.existsSync(path.join(movedAside, 'rootex.db')), 'what was there is kept aside');
  await start();
  cookie = '';
  await call('POST', '/api/auth/login', { email: 'marco@example.org', password: 'password123' });
  const p = await call('GET', `/api/projects/${projectId}`);
  assert.equal(p.status, 200);
  assert.equal(p.data.project.name, 'Moved paper');
  assert.equal((await call('GET', `/api/projects/${projectId}/comments`)).data.threads.length, 1);
});

test('old backups are thinned out: daily for a week, then weekly, then monthly', async () => {
  const { pruneBackups, listBackups } = await import('../server/backup.js');
  const dir = path.join(tmp, 'prune');
  const day = 24 * 3600_000;
  const now = Date.UTC(2026, 11, 18, 12);
  for (let d = 0; d < 120; d++) {
    const t = now - d * day;
    const name = new Date(t).toISOString().replace(/[-:]/g, '').replace(/^(\d{4})(\d{2})(\d{2})T(\d{6}).*$/, '$1-$2-$3_$4');
    fs.mkdirSync(path.join(dir, name), { recursive: true });
    fs.writeFileSync(path.join(dir, name, 'manifest.json'), JSON.stringify({ format: 'rootex-backup', createdAt: t }));
  }
  pruneBackups(dir, now);
  const kept = listBackups(dir);
  const ages = kept.map((b) => Math.round((now - b.createdAt) / day));
  assert.equal(ages.filter((a) => a <= 7).length, 8, 'every backup of the last week');
  assert.ok(ages.filter((a) => a > 7 && a <= 35).length <= 5, 'about one a week for a month');
  assert.ok(ages.filter((a) => a > 35).length <= 4, 'about one a month after that');
  assert.ok(kept.length < 20);
});
