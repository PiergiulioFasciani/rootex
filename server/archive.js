// Moving projects between RooTeX servers, and "download all my projects".
//
// A project archive is an ordinary zip that any unzip program opens:
//   rootex.json       name, settings, comments (with their positions) and version history
//   files/…           the project's files, as they are
//   history/<sha>     file versions referred to by the history (only with history)
// Importing it on another RooTeX server (the usual "Import a .zip") brings all of it back.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import yazl from 'yazl';
import { db, now, newId } from './db.js';
import { config } from './config.js';
import { listTree, absFile, projectDir, writeFileAtomic, cleanPath } from './storage.js';
import { flushProject, anchorFor, rangeOf } from './collab.js';
import { listThreads } from './comments.js';

const FORMAT = 'rootex-project';

function userInfo(id) {
  if (!id) return null;
  const u = db.prepare('SELECT name, email FROM users WHERE id = ?').get(id);
  return u ? { name: u.name, email: u.email } : null;
}

/** Everything about a project except its files, for rootex.json. */
export function projectManifest(project, { history = false } = {}) {
  flushProject(project.id);
  const comments = listThreads(project.id).map((t) => {
    const r = rangeOf(project.id, t.path, t.anchor);
    const raw = db.prepare('SELECT created_by, resolved_at FROM comment_threads WHERE id = ?').get(t.id);
    return {
      path: t.path, from: r?.from ?? null, to: r?.to ?? null, quote: t.quote,
      createdAt: t.createdAt, resolvedAt: raw?.resolved_at || null, author: userInfo(raw?.created_by),
      messages: t.messages.map((m) => {
        const row = db.prepare('SELECT user_id FROM comment_messages WHERE id = ?').get(m.id);
        return { author: userInfo(row?.user_id) || { name: m.author.name }, body: m.body, createdAt: m.createdAt };
      }),
    };
  });
  const snapshots = history
    ? db.prepare('SELECT * FROM snapshots WHERE project_id = ? ORDER BY id').all(project.id).map((s) => ({
      createdAt: s.created_at, kind: s.kind, label: s.label, manifest: JSON.parse(s.manifest), summary: JSON.parse(s.summary || '{}'),
      by: userInfo(s.created_by),
    }))
    : [];
  return {
    format: FORMAT, version: 1, rootexVersion: config.version, exportedAt: Date.now(), exportedFrom: config.publicUrl || null,
    project: {
      name: project.name, mainFile: project.main_file, engine: project.engine, spellLang: project.spell_lang || null,
      wordCount: project.wc_settings ? JSON.parse(project.wc_settings) : null,
    },
    comments,
    history: snapshots,
  };
}

const blobFile = (projectId, sha) => path.join(projectDir(projectId), 'history', 'blobs', sha.slice(0, 2), sha);

/** Add a project to a zip under `prefix` ('' or 'Folder name/'). */
function addProject(zip, project, prefix, { history = false } = {}) {
  const manifest = projectManifest(project, { history });
  zip.addBuffer(Buffer.from(JSON.stringify(manifest, null, 2)), `${prefix}rootex.json`);
  for (const f of listTree(project.id)) if (f.type === 'file') zip.addFile(absFile(project.id, f.path), `${prefix}files/${f.path}`);
  if (history) {
    const shas = new Set(manifest.history.flatMap((s) => Object.values(s.manifest)));
    for (const sha of shas) if (fs.existsSync(blobFile(project.id, sha))) zip.addFile(blobFile(project.id, sha), `${prefix}history/${sha}`, { compress: true });
  }
}

export function streamProjectArchive(project, out) {
  const zip = new yazl.ZipFile();
  zip.outputStream.pipe(out);
  addProject(zip, project, '', { history: true });
  zip.end();
}

/** Every project a user can open, one folder each (files, comments and settings; no history). */
export function streamAllProjects(userId, out) {
  const projects = db.prepare(
    `SELECT p.* FROM projects p JOIN project_members m ON m.project_id = p.id WHERE m.user_id = ? ORDER BY p.name COLLATE NOCASE`
  ).all(userId);
  const zip = new yazl.ZipFile();
  zip.outputStream.pipe(out);
  const used = new Set();
  for (const p of projects) {
    let folder = (p.name.replace(/[\\/:*?"<>|\x00-\x1f]+/g, '_').trim() || 'Project').slice(0, 80);
    for (let i = 2; used.has(folder.toLowerCase()); i++) folder = `${folder.replace(/ \(\d+\)$/, '')} (${i})`;
    used.add(folder.toLowerCase());
    addProject(zip, p, `${folder}/`);
  }
  zip.addBuffer(Buffer.from(`Your RooTeX projects, downloaded ${new Date().toISOString().slice(0, 10)}.

Each folder is one project: its files are in "files", and "rootex.json" keeps its settings
and comments. To bring a project into any RooTeX server, zip its folder and use
"Import a .zip" on the projects page.
`), 'README.txt');
  zip.end();
}

// ------------------------------------------------------------------ importing

/** Find rootex.json in an unpacked zip's entries (at the top, or inside one top-level folder). */
export function findArchive(entries) {
  const m = entries.find((e) => /^([^/]+\/)?rootex\.json$/.test(e.entryName));
  if (!m) return null;
  const prefix = m.entryName.slice(0, -'rootex.json'.length);
  let manifest;
  try { manifest = JSON.parse(m.getData().toString('utf8')); } catch { return null; }
  if (manifest?.format !== FORMAT) return null;
  return { manifest, prefix };
}

/**
 * Fill a freshly created (empty) project from an archive. Files are written by the caller's
 * rules; this adds settings, history and comments. Returns counts.
 */
export function restoreArchiveExtras(projectId, importer, { manifest, prefix }, entries) {
  const p = manifest.project || {};
  const settings = {};
  if (typeof p.mainFile === 'string') settings.main_file = cleanPath(p.mainFile);
  if (['pdflatex', 'xelatex', 'lualatex'].includes(p.engine)) settings.engine = p.engine;
  if (typeof p.spellLang === 'string') settings.spell_lang = p.spellLang;
  if (p.wordCount && typeof p.wordCount === 'object') settings.wc_settings = JSON.stringify(p.wordCount);
  for (const [k, v] of Object.entries(settings)) db.prepare(`UPDATE projects SET ${k} = ? WHERE id = ?`).run(v, projectId);

  // version history: the file versions, then the snapshots that list them
  const blobs = new Map(entries.filter((e) => e.entryName.startsWith(`${prefix}history/`)).map((e) => [e.entryName.slice(prefix.length + 8), e]));
  let snapshots = 0;
  for (const s of Array.isArray(manifest.history) ? manifest.history : []) {
    const files = s.manifest && typeof s.manifest === 'object' ? s.manifest : null;
    if (!files) continue;
    let ok = true;
    for (const sha of Object.values(files)) {
      if (!/^[a-f0-9]{64}$/.test(sha)) { ok = false; break; }
      const target = blobFile(projectId, sha);
      if (fs.existsSync(target)) continue;
      const e = blobs.get(sha);
      if (!e) { ok = false; break; }
      const data = e.getData();
      if (crypto.createHash('sha256').update(data).digest('hex') !== sha) { ok = false; break; }
      writeFileAtomic(target, data);
    }
    if (!ok) continue;
    db.prepare(`INSERT INTO snapshots (project_id, created_at, kind, label, created_by, authors, manifest, summary) VALUES (?, ?, ?, ?, ?, '[]', ?, ?)`)
      .run(projectId, Number(s.createdAt) || now(), ['auto', 'manual', 'created', 'restore', 'before-restore'].includes(s.kind) ? s.kind : 'auto',
        s.label ? String(s.label).slice(0, 200) : null, null, JSON.stringify(files), JSON.stringify(s.summary || {}));
    snapshots++;
  }

  // comments: people are matched by email on this server; others are credited by name
  const byEmail = (who) => (who?.email ? db.prepare('SELECT id FROM users WHERE email = ?').get(String(who.email).toLowerCase())?.id : null);
  let comments = 0;
  for (const c of Array.isArray(manifest.comments) ? manifest.comments : []) {
    let filePath;
    try { filePath = cleanPath(c.path); } catch { continue; }
    if (!fs.existsSync(absFile(projectId, filePath)) || c.from === null || c.from === undefined) continue;
    const anchor = anchorFor(projectId, filePath, Number(c.from), Number(c.to));
    const threadId = newId();
    const creator = byEmail(c.author) || importer.id;
    db.prepare(`INSERT INTO comment_threads (id, project_id, path, anchor, quote, created_by, created_at, resolved_at, resolved_by) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`)
      .run(threadId, projectId, filePath, JSON.stringify(anchor), String(c.quote || '').slice(0, 300), creator, Number(c.createdAt) || now(), c.resolvedAt ? Number(c.resolvedAt) : null, c.resolvedAt ? importer.id : null);
    for (const m of Array.isArray(c.messages) ? c.messages : []) {
      const uid = byEmail(m.author);
      const body = uid ? String(m.body) : `${m.author?.name || 'Someone'}: ${m.body}`;
      db.prepare('INSERT INTO comment_messages (id, thread_id, user_id, body, created_at) VALUES (?, ?, ?, ?, ?)').run(newId(), threadId, uid || importer.id, body.slice(0, 10_000), Number(m.createdAt) || now());
    }
    comments++;
  }
  return { snapshots, comments };
}

