// Backups of a whole RooTeX server: the database and, for every project, its files, live
// editing state and version history (build products are left out: they are recreated by
// compiling).
//
//   <backupDir>/2026-12-18_031500/
//     manifest.json        what this is, when, how big
//     rootex.db            a consistent copy of the database (SQLite VACUUM INTO)
//     projects/<id>/{files,ydocs,history}/…
//
// A file that hasn't changed since the previous backup is hard-linked to it instead of
// copied, so a daily backup only costs the space of what changed. Restoring needs RooTeX to
// be stopped: see restoreBackup() and `npm run restore`.
import fs from 'node:fs';
import path from 'node:path';
import express from 'express';
import yazl from 'yazl';
import { config } from './config.js';
import { HttpError } from './util.js';

const KEEP_PARTS = ['files', 'ydocs', 'history'];
const DAY = 24 * 3600_000;
const NAME = /^\d{4}-\d{2}-\d{2}_\d{6}(-\w+)?$/;

const stampOf = (d = new Date()) => d.toISOString().replace(/[-:]/g, '').replace(/^(\d{4})(\d{2})(\d{2})T(\d{6}).*$/, '$1-$2-$3_$4');

/** Complete backups in a folder, newest first. */
export function listBackups(dir = config.backupDir) {
  let names = [];
  try { names = fs.readdirSync(dir); } catch { return []; }
  return names.filter((n) => NAME.test(n)).map((name) => {
    try {
      const m = JSON.parse(fs.readFileSync(path.join(dir, name, 'manifest.json'), 'utf8'));
      if (m.format !== 'rootex-backup') return null;
      return { name, ...m };
    } catch { return null; }
  }).filter(Boolean).sort((a, b) => b.createdAt - a.createdAt);
}

async function walk(dir, rel = '') {
  const out = [];
  let entries = [];
  try { entries = await fs.promises.readdir(path.join(dir, rel), { withFileTypes: true }); } catch { return out; }
  for (const e of entries) {
    const r = rel ? `${rel}/${e.name}` : e.name;
    if (e.isDirectory()) out.push(...await walk(dir, r));
    else if (e.isFile()) out.push(r);
  }
  return out;
}

/** Copy src to dst, or hard-link dst to prev when prev is the same file (size and time). */
async function copyOrLink(src, dst, prev, st) {
  await fs.promises.mkdir(path.dirname(dst), { recursive: true });
  if (prev) {
    try {
      const p = await fs.promises.stat(prev);
      if (p.size === st.size && Math.abs(p.mtimeMs - st.mtimeMs) < 1) { await fs.promises.link(prev, dst); return { linked: true }; }
    } catch { /* no previous copy */ }
  }
  await fs.promises.copyFile(src, dst);
  await fs.promises.utimes(dst, st.atime, st.mtime);
  return { linked: false };
}

let running = null;

/**
 * Make a backup now. Needs the server's database handle and a way to save open documents
 * first. Resolves to the new backup's manifest (with its name).
 */
export function runBackup({ db, saveAll, reason = 'manual', version = config.version } = {}) {
  if (running) return running;
  running = (async () => {
    saveAll?.();
    const dir = config.backupDir;
    await fs.promises.mkdir(dir, { recursive: true });
    const name = stampOf();
    const tmp = path.join(dir, `${name}.partial`);
    const dest = path.join(dir, name);
    await fs.promises.rm(tmp, { recursive: true, force: true });
    await fs.promises.mkdir(tmp, { recursive: true });
    const prev = listBackups(dir)[0];
    const prevDir = prev ? path.join(dir, prev.name) : null;
    const started = Date.now();
    try {
      // 1. the database, consistent even while the server is writing to it
      db.exec(`VACUUM INTO '${path.join(tmp, 'rootex.db').replace(/'/g, "''")}'`);
      let bytes = (await fs.promises.stat(path.join(tmp, 'rootex.db'))).size;
      let files = 1;
      let copied = 0;
      // 2. the projects
      const projectsRoot = path.join(config.dataDir, 'projects');
      let ids = [];
      try { ids = (await fs.promises.readdir(projectsRoot, { withFileTypes: true })).filter((e) => e.isDirectory()).map((e) => e.name); } catch { /* none yet */ }
      for (const id of ids) {
        for (const part of KEEP_PARTS) {
          const base = path.join(projectsRoot, id, part);
          for (const rel of await walk(base)) {
            const src = path.join(base, rel);
            let st;
            try { st = await fs.promises.stat(src); } catch { continue; } // deleted meanwhile
            const target = path.join(tmp, 'projects', id, part, rel);
            const old = prevDir ? path.join(prevDir, 'projects', id, part, rel) : null;
            try {
              const r = await copyOrLink(src, target, old, st);
              if (!r.linked) copied += st.size;
            } catch (err) { if (err.code !== 'ENOENT') throw err; continue; }
            bytes += st.size;
            files++;
          }
        }
      }
      const manifest = {
        format: 'rootex-backup', version: 1, rootexVersion: version, reason,
        createdAt: Date.now(), seconds: Math.round((Date.now() - started) / 100) / 10,
        projects: ids.length, files, bytes, newBytes: copied + (await fs.promises.stat(path.join(tmp, 'rootex.db'))).size,
      };
      await fs.promises.writeFile(path.join(tmp, 'manifest.json'), JSON.stringify(manifest, null, 2));
      await fs.promises.rename(tmp, dest);
      pruneBackups(dir);
      return { name, ...manifest };
    } catch (err) {
      await fs.promises.rm(tmp, { recursive: true, force: true }).catch(() => {});
      throw err;
    }
  })().finally(() => { running = null; });
  return running;
}

/**
 * Keep: every backup of the last 7 days, then one a week for 4 weeks, then one a month for
 * 6 months. (Hard links mean deleting an old backup frees only what no other backup shares.)
 */
export function pruneBackups(dir = config.backupDir, nowMs = Date.now()) {
  const all = listBackups(dir);
  const keep = new Set();
  const seen = new Set();
  for (const b of all) { // newest first
    const age = nowMs - b.createdAt;
    const d = new Date(b.createdAt);
    if (age <= 7 * DAY) keep.add(b.name);
    else if (age <= 35 * DAY) {
      const week = `w${Math.floor(b.createdAt / (7 * DAY))}`;
      if (!seen.has(week)) { seen.add(week); keep.add(b.name); }
    } else if (age <= 220 * DAY) {
      const month = `m${d.getUTCFullYear()}-${d.getUTCMonth()}`;
      if (!seen.has(month)) { seen.add(month); keep.add(b.name); }
    }
  }
  if (all.length) keep.add(all[0].name); // never delete the newest
  const removed = [];
  for (const b of all) {
    if (keep.has(b.name)) continue;
    fs.rmSync(path.join(dir, b.name), { recursive: true, force: true });
    removed.push(b.name);
  }
  // leftovers of interrupted backups
  try { for (const n of fs.readdirSync(dir)) if (n.endsWith('.partial')) fs.rmSync(path.join(dir, n), { recursive: true, force: true }); } catch { /* none */ }
  return removed;
}

/** A backup as a zip download (streamed; nothing is held in memory). */
export async function zipBackup(name, out) {
  if (!NAME.test(name)) throw new HttpError(400, 'Unknown backup.');
  const root = path.join(config.backupDir, name);
  if (!fs.existsSync(path.join(root, 'manifest.json'))) throw new HttpError(404, 'No such backup.');
  const zip = new yazl.ZipFile();
  zip.outputStream.pipe(out);
  for (const rel of await walk(root)) zip.addFile(path.join(root, rel), `rootex-backup-${name}/${rel}`, { compress: !/\.(png|jpe?g|pdf|gz|zip)$/i.test(rel) });
  zip.end();
}

// ------------------------------------------------------------------ restoring (server stopped)

function copyTree(src, dst) {
  fs.mkdirSync(dst, { recursive: true });
  for (const e of fs.readdirSync(src, { withFileTypes: true })) {
    const s = path.join(src, e.name);
    const d = path.join(dst, e.name);
    if (e.isDirectory()) copyTree(s, d);
    else if (e.isFile()) fs.copyFileSync(s, d);
  }
}

/** Is a RooTeX server running on this data folder? (It writes its process id there.) */
export function serverRunning(dataDir = config.dataDir) {
  try {
    const pid = Number(fs.readFileSync(path.join(dataDir, 'server.pid'), 'utf8'));
    if (!pid || pid === process.pid) return false;
    process.kill(pid, 0);
    return true;
  } catch { return false; }
}

/**
 * Replace the data folder's database and projects with a backup (a backup folder, or its
 * unpacked zip). What was there is moved aside to <dataDir>/before-restore-<date>/, not deleted.
 * Only while RooTeX is stopped.
 */
export function restoreBackup(source, dataDir = config.dataDir) {
  if (serverRunning(dataDir)) throw new Error('Stop RooTeX first: it is running on this data folder.');
  // a downloaded zip unpacks to rootex-backup-<name>/…
  let root = source;
  if (!fs.existsSync(path.join(root, 'manifest.json'))) {
    const inner = fs.existsSync(root) ? fs.readdirSync(root).find((n) => n.startsWith('rootex-backup-')) : null;
    if (inner) root = path.join(root, inner);
  }
  let manifest;
  try { manifest = JSON.parse(fs.readFileSync(path.join(root, 'manifest.json'), 'utf8')); } catch { throw new Error(`${source} is not a RooTeX backup.`); }
  if (manifest.format !== 'rootex-backup') throw new Error(`${source} is not a RooTeX backup.`);
  if (!fs.existsSync(path.join(root, 'rootex.db'))) throw new Error('The backup has no database.');

  const aside = path.join(dataDir, `before-restore-${stampOf()}`);
  fs.mkdirSync(aside, { recursive: true });
  for (const n of ['rootex.db', 'rootex.db-wal', 'rootex.db-shm', 'projects']) {
    const p = path.join(dataDir, n);
    if (fs.existsSync(p)) fs.renameSync(p, path.join(aside, n));
  }
  fs.copyFileSync(path.join(root, 'rootex.db'), path.join(dataDir, 'rootex.db'));
  if (fs.existsSync(path.join(root, 'projects'))) copyTree(path.join(root, 'projects'), path.join(dataDir, 'projects'));
  else fs.mkdirSync(path.join(dataDir, 'projects'), { recursive: true });
  return { manifest, movedAside: aside };
}

// ------------------------------------------------------------------ schedule and admin API

/** Back up once a day (checked every half hour), if switched on. */
export function startBackupSchedule({ db, saveAll, getSetting }) {
  const due = () => {
    if (!getSetting('backups', { enabled: true }).enabled) return;
    const last = listBackups()[0];
    if (last && Date.now() - last.createdAt < 23 * 3600_000) return;
    runBackup({ db, saveAll, reason: 'daily' })
      .then((b) => console.log(`[backup] ${b.name}: ${b.projects} projects, ${(b.bytes / 1e6).toFixed(1)} MB (${(b.newBytes / 1e6).toFixed(1)} MB new)`))
      .catch((err) => console.error('[backup] failed:', err.message));
  };
  setTimeout(due, 2 * 60_000).unref?.();
  setInterval(due, 30 * 60_000).unref?.();
}

export function backupAdminRouter({ requireAdmin, db, saveAll, getSetting, setSetting }) {
  const r = express.Router();
  r.use(requireAdmin);
  const state = () => {
    const list = listBackups();
    return {
      enabled: getSetting('backups', { enabled: true }).enabled,
      dir: config.backupDir,
      sameDisk: config.backupDir.startsWith(config.dataDir + path.sep),
      desktop: config.desktop,
      backups: list.map(({ name, createdAt, reason, projects, files, bytes, newBytes, rootexVersion }) => ({ name, createdAt, reason, projects, files, bytes, newBytes, rootexVersion })),
    };
  };
  r.get('/', (_req, res) => res.json(state()));
  r.put('/', (req, res) => { setSetting('backups', { enabled: !!req.body.enabled }); res.json(state()); });
  r.post('/', async (_req, res) => {
    const b = await runBackup({ db, saveAll, reason: 'manual' });
    res.json({ backup: b, ...state() });
  });
  r.get('/:name/download', async (req, res) => {
    res.attachment(`rootex-backup-${req.params.name}.zip`).type('application/zip');
    await zipBackup(req.params.name, res);
  });
  r.delete('/:name', (req, res) => {
    if (!NAME.test(req.params.name) || !listBackups().some((b) => b.name === req.params.name)) throw new HttpError(404, 'No such backup.');
    fs.rmSync(path.join(config.backupDir, req.params.name), { recursive: true, force: true });
    res.json(state());
  });
  return r;
}
