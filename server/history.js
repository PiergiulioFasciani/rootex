// Version history: automatic and named snapshots of a whole project.
//
// A snapshot is a manifest {path: sha256} stored in SQLite. File contents are stored once per
// unique hash under data/projects/<id>/history/blobs/, so unchanged files cost nothing.
// Automatic snapshots are taken after a burst of editing goes quiet (or every few minutes
// during long sessions), so you can always get back to "how it was an hour ago".
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { diffLines } from 'diff';
import { db, now } from './db.js';
import { projectDir, filesDir, listTree, absFile, isTextPath, writeFileAtomic } from './storage.js';
import { flushProject, setText, closeRooms, removeYdocState } from './collab.js';
import { userColor } from './util.js';

const IDLE_MS = Number(process.env.HISTORY_IDLE_SECONDS || 120) * 1000; // snapshot after 2 min without edits
const MAX_GAP_MS = Number(process.env.HISTORY_MAX_GAP_SECONDS || 600) * 1000; // …or at least every 10 min while editing

const blobDir = (projectId) => path.join(projectDir(projectId), 'history', 'blobs');
const blobPath = (projectId, sha) => path.join(blobDir(projectId), sha.slice(0, 2), sha);

function storeBlob(projectId, data) {
  const sha = crypto.createHash('sha256').update(data).digest('hex');
  const p = blobPath(projectId, sha);
  if (!fs.existsSync(p)) writeFileAtomic(p, data);
  return sha;
}

export function readBlob(projectId, sha) {
  return fs.readFileSync(blobPath(projectId, sha));
}

export function currentManifest(projectId) {
  flushProject(projectId);
  const manifest = {};
  for (const f of listTree(projectId)) {
    if (f.type !== 'file') continue;
    manifest[f.path] = storeBlob(projectId, fs.readFileSync(absFile(projectId, f.path)));
  }
  return manifest;
}

function latest(projectId) {
  return db.prepare('SELECT * FROM snapshots WHERE project_id = ? ORDER BY id DESC LIMIT 1').get(projectId);
}

/** Per-file changes between two manifests, with line counts for text files. */
export function compareManifests(projectId, before, after) {
  const files = [];
  let added = 0;
  let removed = 0;
  const paths = new Set([...Object.keys(before), ...Object.keys(after)]);
  for (const p of [...paths].sort()) {
    const a = before[p];
    const b = after[p];
    if (a === b) continue;
    const status = !a ? 'added' : !b ? 'deleted' : 'modified';
    let plus = 0;
    let minus = 0;
    if (isTextPath(p)) {
      const oldText = a ? readBlob(projectId, a).toString('utf8') : '';
      const newText = b ? readBlob(projectId, b).toString('utf8') : '';
      for (const part of diffLines(oldText, newText)) {
        if (part.added) plus += part.count;
        else if (part.removed) minus += part.count;
      }
    }
    added += plus;
    removed += minus;
    files.push({ path: p, status, added: plus, removed: minus });
  }
  return { files, added, removed };
}

/**
 * Take a snapshot. Automatic snapshots are skipped when nothing changed.
 * Returns the snapshot row (or the latest one when nothing changed).
 */
export function takeSnapshot(projectId, { kind = 'auto', label = null, userId = null, authors = [] } = {}) {
  const manifest = currentManifest(projectId);
  const prev = latest(projectId);
  const prevManifest = prev ? JSON.parse(prev.manifest) : {};
  const summary = compareManifests(projectId, prevManifest, manifest);
  if (prev && summary.files.length === 0 && kind === 'auto') return prev;
  if (prev && summary.files.length === 0 && label && !prev.label) {
    db.prepare('UPDATE snapshots SET label = ? WHERE id = ?').run(label, prev.id);
    return db.prepare('SELECT * FROM snapshots WHERE id = ?').get(prev.id);
  }
  const { lastInsertRowid } = db.prepare(
    `INSERT INTO snapshots (project_id, created_at, kind, label, created_by, authors, manifest, summary)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(projectId, now(), kind, label, userId, JSON.stringify([...new Set(authors)]), JSON.stringify(manifest),
    JSON.stringify({ files: summary.files.length, added: summary.added, removed: summary.removed }));
  return db.prepare('SELECT * FROM snapshots WHERE id = ?').get(Number(lastInsertRowid));
}

// ------------------------------------------------------------------ automatic snapshots

const pending = new Map(); // projectId -> { authors: Set, first: number, timer }

/** Record that someone changed the project; a snapshot follows once editing pauses. */
export function noteActivity(projectId, userId) {
  let p = pending.get(projectId);
  if (!p) {
    p = { authors: new Set(), first: Date.now(), timer: null };
    pending.set(projectId, p);
  }
  if (userId) p.authors.add(userId);
  clearTimeout(p.timer);
  const overdue = Date.now() - p.first >= MAX_GAP_MS;
  p.timer = setTimeout(() => flushActivity(projectId), overdue ? 0 : IDLE_MS);
}

export function flushActivity(projectId) {
  const p = pending.get(projectId);
  if (!p) return;
  pending.delete(projectId);
  clearTimeout(p.timer);
  try {
    if (!fs.existsSync(filesDir(projectId))) return; // project deleted meanwhile
    takeSnapshot(projectId, { kind: 'auto', authors: [...p.authors] });
  } catch (err) {
    console.error(`[history] snapshot failed for ${projectId}:`, err.message);
  }
}

export function flushAllActivity() {
  for (const id of [...pending.keys()]) flushActivity(id);
}

// ------------------------------------------------------------------ reading

function userInfo(ids) {
  if (!ids.length) return [];
  const rows = db.prepare(`SELECT id, name FROM users WHERE id IN (${ids.map(() => '?').join(',')})`).all(...ids);
  return rows.map((u) => ({ id: u.id, name: u.name, color: userColor(u.id) }));
}

export function listSnapshots(projectId, limit = 300) {
  return db.prepare('SELECT * FROM snapshots WHERE project_id = ? ORDER BY id DESC LIMIT ?').all(projectId, limit)
    .map((s) => ({
      id: s.id,
      createdAt: s.created_at,
      kind: s.kind,
      label: s.label,
      authors: userInfo(JSON.parse(s.authors).concat(s.created_by ? [s.created_by] : []).filter((v, i, a) => a.indexOf(v) === i)),
      summary: JSON.parse(s.summary),
    }));
}

export function getSnapshot(projectId, id) {
  return db.prepare('SELECT * FROM snapshots WHERE project_id = ? AND id = ?').get(projectId, Number(id));
}

export function previousSnapshot(projectId, id) {
  return db.prepare('SELECT * FROM snapshots WHERE project_id = ? AND id < ? ORDER BY id DESC LIMIT 1').get(projectId, Number(id));
}

// ------------------------------------------------------------------ restoring

/**
 * Restore a whole snapshot, or one file of it. A safety snapshot of the current state is taken
 * first, so a restore can itself be undone from the history.
 * Returns the list of paths that changed.
 */
export function restoreSnapshot(projectId, snap, { userId, onlyPath = null } = {}) {
  takeSnapshot(projectId, { kind: 'before-restore', userId, authors: userId ? [userId] : [] });
  const target = JSON.parse(snap.manifest);
  const current = currentManifest(projectId);
  const changed = [];
  const paths = onlyPath ? [onlyPath] : [...new Set([...Object.keys(target), ...Object.keys(current)])];
  for (const p of paths) {
    if (target[p] === current[p]) continue;
    const abs = absFile(projectId, p);
    if (!target[p]) {
      closeRooms(projectId, p, 'file restored');
      fs.rmSync(abs, { force: true });
      removeYdocState(projectId, p);
    } else {
      const data = readBlob(projectId, target[p]);
      if (isTextPath(p)) {
        if (!fs.existsSync(abs)) writeFileAtomic(abs, '');
        setText(projectId, p, data.toString('utf8')); // live for anyone editing it
      } else {
        writeFileAtomic(abs, data);
      }
    }
    changed.push(p);
  }
  const label = snap.label ? `“${snap.label}”` : new Date(snap.created_at).toISOString().slice(0, 16).replace('T', ' ');
  takeSnapshot(projectId, { kind: 'restore', label: onlyPath ? `Restored ${onlyPath} from ${label}` : `Restored ${label}`, userId, authors: userId ? [userId] : [] });
  return changed;
}
