import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import express from 'express';
import AdmZip from 'adm-zip';
import { findArchive, restoreArchiveExtras, streamProjectArchive, streamAllProjects } from './archive.js';
import { db, newId, now, transaction } from './db.js';
import { config } from './config.js';
import { requireUser } from './auth.js';
import {
  HttpError, hasRole, ROLE_RANK, SHAREABLE_ROLES, normalizeEmail, isValidEmail, userColor,
} from './util.js';
import {
  projectDir, filesDir, outputDir, initProjectDirs, listTree, cleanPath, absFile, isTextPath,
  writeFileAtomic, dirSize,
} from './storage.js';
import {
  flushProject, readText, setText, closeRooms, disconnectUser, moveYdocState, removeYdocState,
} from './collab.js';
import { compileProject, ENGINES } from './compile.js';
import { broadcast, kickUser, closeProject, setConnectionRole } from './events.js';
import {
  takeSnapshot, noteActivity, listSnapshots, currentManifest, getSnapshot, previousSnapshot, compareManifests, readBlob, restoreSnapshot,
} from './history.js';
import { forwardSearch, reverseSearch } from './synctex.js';
import { slideMap, previewFrame } from './slides.js';
import { buildOutline } from './outline.js';
import { CATEGORIES, getTemplate, listTemplates, materialize } from './templates.js';
import { analysePreamble, applyPreamble } from './preamble.js';
import { searchProject, replaceInProject } from './search.js';
import { mailEnabled, sendMailQuietly, inviteMessage, baseUrl } from './mail.js';
import { commentRoutes, moveComments, deleteComments } from './comments.js';
import { fontCatalogue } from './fonts.js';
import { SPELL_LANGS, detectLanguage, wcSettings, cleanWcSettings, countProject, checkGrammar, renderCsv } from './writing.js';

const MAX_PROJECT_BYTES = 500 * 1024 * 1024;

export const projectsRouter = express.Router();
projectsRouter.use(requireUser);

// ---------------------------------------------------------------------------- helpers

export function getMembership(projectId, userId) {
  const project = db.prepare('SELECT * FROM projects WHERE id = ?').get(projectId);
  if (!project) return null;
  const m = db.prepare('SELECT role FROM project_members WHERE project_id = ? AND user_id = ?').get(projectId, userId);
  return m ? { project, role: m.role } : null;
}

function load(req, minRole) {
  const ctx = getMembership(req.params.id, req.user.id);
  if (!ctx) throw new HttpError(404, 'Project not found, or you do not have access to it.');
  if (!hasRole(ctx.role, minRole)) {
    throw new HttpError(403, minRole === 'owner'
      ? 'Only the project owner can do this.'
      : `You need ${minRole} access to do this.`);
  }
  return ctx;
}

function projectJson(p, role, { full = false } = {}) {
  const base = { id: p.id, name: p.name, mainFile: p.main_file, engine: p.engine, ownerId: p.owner_id, role, updatedAt: p.updated_at, createdAt: p.created_at };
  if (!full) return base;
  const detected = detectLanguage(p.id, p.main_file);
  return { ...base, spellLang: p.spell_lang || detected || 'en-US', spellLangAuto: !p.spell_lang, wordCount: wcSettings(p) };
}

function touch(projectId) {
  db.prepare('UPDATE projects SET updated_at = ? WHERE id = ?').run(now(), projectId);
}

function treeChanged(projectId, extra = {}, userId = null) {
  touch(projectId);
  noteActivity(projectId, userId);
  broadcast(projectId, { type: 'tree', ...extra });
}

function cleanName(name) {
  const n = String(name || '').trim().slice(0, 120);
  if (!n) throw new HttpError(400, 'Please give the project a name.');
  return n;
}

function insertProject(ownerId, name, mainFile = 'main.tex') {
  const id = newId();
  const t = now();
  transaction(() => {
    db.prepare('INSERT INTO projects (id, name, owner_id, main_file, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)')
      .run(id, name, ownerId, mainFile, t, t);
    db.prepare('INSERT INTO project_members (project_id, user_id, role, added_at) VALUES (?, ?, ?, ?)')
      .run(id, ownerId, 'owner', t);
  });
  initProjectDirs(id);
  return id;
}

function guessMainFile(projectId) {
  const tex = listTree(projectId).filter((f) => f.type === 'file' && f.path.endsWith('.tex'));
  const preferred = ['main.tex', 'paper.tex', 'thesis.tex', 'document.tex'];
  for (const p of preferred) if (tex.some((f) => f.path === p)) return p;
  const withClass = tex.find((f) => /\\documentclass/.test(fs.readFileSync(absFile(projectId, f.path), 'utf8')));
  return withClass?.path || tex[0]?.path || 'main.tex';
}

const rawBody = express.raw({ type: () => true, limit: `${config.maxUploadMb}mb` });

// ---------------------------------------------------------------------------- projects

projectsRouter.get('/', (req, res) => {
  const rows = db.prepare(
    `SELECT p.*, m.role, u.name AS owner_name
     FROM project_members m JOIN projects p ON p.id = m.project_id JOIN users u ON u.id = p.owner_id
     WHERE m.user_id = ? ORDER BY p.updated_at DESC`
  ).all(req.user.id);
  res.json({ projects: rows.map((r) => ({ ...projectJson(r, r.role), ownerName: r.owner_name })) });
});

// Document font, size and packages, for the formatting toolbar (always the main file's preamble).
function mainText(project) {
  const main = project.main_file || 'main.tex';
  if (!fs.existsSync(absFile(project.id, main))) throw new HttpError(404, `The main file ${main} doesn't exist.`);
  return { main, text: readText(project.id, main) };
}

projectsRouter.get('/:id/preamble', (req, res) => {
  const { project } = load(req, 'viewer');
  const { main, text } = mainText(project);
  res.json({ main, ...analysePreamble(text), fonts: fontCatalogue() });
});

projectsRouter.post('/:id/preamble', (req, res) => {
  const { project } = load(req, 'editor');
  const { main, text } = mainText(project);
  const { font, size, packages } = req.body || {};
  let next;
  try {
    next = applyPreamble(text, {
      font: font === undefined ? undefined : String(font),
      size: size ? String(size) : undefined,
      packages: Array.isArray(packages) ? packages.slice(0, 10) : [],
    });
  } catch (err) {
    throw new HttpError(400, err.message);
  }
  if (next !== text) {
    setText(project.id, main, next); // live for everyone editing main.tex
    noteActivity(project.id, req.user.id);
  }
  res.json({ main, changed: next !== text, ...analysePreamble(next) });
});

projectsRouter.post('/:id/search', async (req, res) => {
  const { project } = load(req, 'viewer');
  res.json(await searchProject(project.id, req.body || {}));
});

projectsRouter.post('/:id/replace', async (req, res) => {
  const { project } = load(req, 'editor');
  const r = await replaceInProject(project.id, req.user.id, req.body || {});
  if (r.count) noteActivity(project.id, req.user.id);
  res.json(r);
});

commentRoutes(projectsRouter, load);

projectsRouter.get('/templates', (_req, res) => {
  res.json({ categories: CATEGORIES.map(([id, name]) => ({ id, name })), templates: listTemplates() });
});

projectsRouter.post('/', (req, res) => {
  const name = cleanName(req.body.name);
  const template = getTemplate(String(req.body.template || 'blank')) || getTemplate('blank');
  const layout = req.body.layout === 'split' ? 'split' : 'single';
  const id = insertProject(req.user.id, name, template.mainFile);
  materialize(template, filesDir(id), { layout });
  if (template.engine !== 'pdflatex') db.prepare('UPDATE projects SET engine = ? WHERE id = ?').run(template.engine, id);
  if (template.wordCount) db.prepare('UPDATE projects SET wc_settings = ? WHERE id = ?').run(JSON.stringify(cleanWcSettings(template.wordCount)), id);
  if (template.language) db.prepare('UPDATE projects SET spell_lang = ? WHERE id = ?').run(template.language, id);
  takeSnapshot(id, { kind: 'created', userId: req.user.id, authors: [req.user.id] });
  res.json({ project: projectJson(db.prepare('SELECT * FROM projects WHERE id = ?').get(id), 'owner') });
});

projectsRouter.post('/import', rawBody, (req, res) => {
  if (!Buffer.isBuffer(req.body) || !req.body.length) throw new HttpError(400, 'Upload a .zip file.');
  let zip;
  try { zip = new AdmZip(req.body); } catch { throw new HttpError(400, 'That file is not a valid zip archive.'); }
  const entries = zip.getEntries().filter((e) => !e.isDirectory && !e.entryName.startsWith('__MACOSX/') && !/(^|\/)\.DS_Store$/.test(e.entryName));
  if (!entries.length) throw new HttpError(400, 'The zip archive is empty.');
  if (entries.length > 5000) throw new HttpError(400, 'Too many files in the archive (max 5000).');
  const declared = entries.reduce((n, e) => n + (e.header.size || 0), 0);
  if (declared > MAX_PROJECT_BYTES) throw new HttpError(400, 'The archive is too large once unpacked.');

  // Strip a single shared top-level folder ("my-paper/main.tex" -> "main.tex").
  const firstSegs = new Set(entries.map((e) => e.entryName.split('/')[0]));
  const strip = firstSegs.size === 1 && entries.every((e) => e.entryName.includes('/')) ? [...firstSegs][0].length + 1 : 0;

  // A RooTeX project archive (from "Download for another RooTeX server") brings its settings,
  // comments and history; any other zip is just files.
  const archive = findArchive(entries);
  const name = cleanName(archive?.manifest.project?.name || req.query.name || 'Imported project');
  const id = insertProject(req.user.id, name);
  let written = 0;
  let extras = null;
  try {
    for (const e of entries) {
      let entryName = e.entryName.slice(strip);
      if (archive) {
        if (!e.entryName.startsWith(`${archive.prefix}files/`)) continue;
        entryName = e.entryName.slice(archive.prefix.length + 6);
      }
      const rel = cleanPath(entryName); // rejects ../ and absolute paths
      const data = e.getData();
      written += data.length;
      if (written > MAX_PROJECT_BYTES) throw new HttpError(400, 'The archive is too large once unpacked.');
      writeFileAtomic(absFile(id, rel), data);
    }
    db.prepare('UPDATE projects SET main_file = ? WHERE id = ?').run(guessMainFile(id), id);
    if (archive) extras = restoreArchiveExtras(id, req.user, archive, entries);
  } catch (err) {
    db.prepare('DELETE FROM projects WHERE id = ?').run(id);
    fs.rmSync(projectDir(id), { recursive: true, force: true });
    throw err;
  }
  takeSnapshot(id, { kind: 'created', userId: req.user.id, authors: [req.user.id], label: archive ? 'Imported from another RooTeX' : null });
  res.json({ project: projectJson(db.prepare('SELECT * FROM projects WHERE id = ?').get(id), 'owner'), imported: extras });
});

// Every project you can open, as one zip (a folder per project).
projectsRouter.get('/export-all.zip', (req, res) => {
  res.attachment(`rootex-projects-${new Date().toISOString().slice(0, 10)}.zip`).type('application/zip');
  streamAllProjects(req.user.id, res);
});

projectsRouter.get('/:id', (req, res) => {
  const { project, role } = load(req, 'viewer');
  res.json({ project: projectJson(project, role, { full: true }), engines: Object.keys(ENGINES), languages: SPELL_LANGS });
});

projectsRouter.patch('/:id', (req, res) => {
  const { project, role } = load(req, 'editor');
  const { name, mainFile, engine, spellLang, wordCount } = req.body;
  if (spellLang !== undefined) {
    if (spellLang !== null && !SPELL_LANGS[spellLang]) throw new HttpError(400, 'Unknown language.');
    db.prepare('UPDATE projects SET spell_lang = ? WHERE id = ?').run(spellLang, project.id);
  }
  if (wordCount !== undefined) {
    const merged = { ...wcSettings(project), ...cleanWcSettings(wordCount || {}) };
    db.prepare('UPDATE projects SET wc_settings = ? WHERE id = ?').run(JSON.stringify(merged), project.id);
  }
  if (name !== undefined) {
    if (!hasRole(role, 'owner')) throw new HttpError(403, 'Only the owner can rename the project.');
    db.prepare('UPDATE projects SET name = ? WHERE id = ?').run(cleanName(name), project.id);
  }
  if (mainFile !== undefined) db.prepare('UPDATE projects SET main_file = ? WHERE id = ?').run(cleanPath(mainFile), project.id);
  if (engine !== undefined) {
    if (!ENGINES[engine]) throw new HttpError(400, 'Unknown engine.');
    db.prepare('UPDATE projects SET engine = ? WHERE id = ?').run(engine, project.id);
  }
  touch(project.id);
  const updated = projectJson(db.prepare('SELECT * FROM projects WHERE id = ?').get(project.id), role, { full: true });
  broadcast(project.id, { type: 'project', project: { name: updated.name, mainFile: updated.mainFile, engine: updated.engine, spellLang: updated.spellLang, wordCount: updated.wordCount } });
  res.json({ project: updated });
});

projectsRouter.delete('/:id', (req, res) => {
  const { project } = load(req, 'owner');
  closeRooms(project.id, null, 'project deleted');
  closeProject(project.id);
  db.prepare('DELETE FROM projects WHERE id = ?').run(project.id);
  fs.rmSync(projectDir(project.id), { recursive: true, force: true });
  res.json({ ok: true });
});

projectsRouter.post('/:id/copy', (req, res) => {
  const { project } = load(req, 'viewer');
  flushProject(project.id);
  const id = insertProject(req.user.id, cleanName(req.body.name || `${project.name} (copy)`), project.main_file);
  fs.cpSync(filesDir(project.id), filesDir(id), { recursive: true });
  db.prepare('UPDATE projects SET engine = ? WHERE id = ?').run(project.engine, id);
  takeSnapshot(id, { kind: 'created', userId: req.user.id, authors: [req.user.id] });
  res.json({ project: projectJson(db.prepare('SELECT * FROM projects WHERE id = ?').get(id), 'owner') });
});

projectsRouter.post('/:id/leave', (req, res) => {
  const { project, role } = load(req, 'viewer');
  if (role === 'owner') throw new HttpError(400, 'The owner cannot leave. Transfer ownership or delete the project.');
  db.prepare('DELETE FROM project_members WHERE project_id = ? AND user_id = ?').run(project.id, req.user.id);
  disconnectUser(project.id, req.user.id);
  kickUser(project.id, req.user.id, 'you left the project');
  res.json({ ok: true });
});

// ---------------------------------------------------------------------------- sharing

projectsRouter.get('/:id/members', (req, res) => {
  const { project, role } = load(req, 'viewer');
  const members = db.prepare(
    `SELECT u.id, u.name, u.email, m.role FROM project_members m JOIN users u ON u.id = m.user_id
     WHERE m.project_id = ? ORDER BY CASE m.role WHEN 'owner' THEN 0 WHEN 'editor' THEN 1 WHEN 'reviewer' THEN 2 ELSE 3 END, u.name`
  ).all(project.id).map((m) => ({ ...m, color: userColor(m.id) }));
  const isOwner = role === 'owner';
  res.json({
    members,
    invites: isOwner ? db.prepare('SELECT id, email, role FROM project_invites WHERE project_id = ?').all(project.id) : [],
    links: isOwner ? db.prepare('SELECT token, role, created_at AS createdAt FROM share_links WHERE project_id = ?').all(project.id) : [],
  });
});

projectsRouter.post('/:id/members', async (req, res) => {
  const { project } = load(req, 'owner');
  const email = normalizeEmail(req.body.email);
  const role = req.body.role;
  if (!isValidEmail(email)) throw new HttpError(400, 'Enter a valid email address.');
  if (!SHAREABLE_ROLES.includes(role)) throw new HttpError(400, 'Choose editor, reviewer or viewer.');
  const user = db.prepare('SELECT * FROM users WHERE email = ?').get(email);
  if (user) {
    const existing = db.prepare('SELECT role FROM project_members WHERE project_id = ? AND user_id = ?').get(project.id, user.id);
    if (existing?.role === 'owner') throw new HttpError(400, 'That person owns this project.');
    db.prepare(
      `INSERT INTO project_members (project_id, user_id, role, added_at) VALUES (?, ?, ?, ?)
       ON CONFLICT(project_id, user_id) DO UPDATE SET role = excluded.role`
    ).run(project.id, user.id, role, now());
    if (existing) { disconnectUser(project.id, user.id); setConnectionRole(project.id, user.id, role); }
    const mail = !existing && mailEnabled()
      ? await sendMailQuietly(inviteMessage({ to: email, inviter: req.user.name, project: project.name, role, url: `${baseUrl(req)}/project/${project.id}`, hasAccount: true }))
      : { sent: false };
    return res.json({ added: true, pending: false, emailed: mail.sent });
  }
  db.prepare(
    `INSERT INTO project_invites (id, project_id, email, role, invited_by, created_at) VALUES (?, ?, ?, ?, ?, ?)
     ON CONFLICT(project_id, email) DO UPDATE SET role = excluded.role`
  ).run(newId(), project.id, email, role, req.user.id, now());
  const mail = mailEnabled()
    ? await sendMailQuietly(inviteMessage({ to: email, inviter: req.user.name, project: project.name, role, url: `${baseUrl(req)}/register?email=${encodeURIComponent(email)}`, hasAccount: false }))
    : { sent: false };
  res.json({ added: false, pending: true, emailed: mail.sent });
});

projectsRouter.patch('/:id/members/:userId', (req, res) => {
  const { project } = load(req, 'owner');
  const target = db.prepare('SELECT role FROM project_members WHERE project_id = ? AND user_id = ?').get(project.id, req.params.userId);
  if (!target) throw new HttpError(404, 'Member not found.');
  const role = req.body.role;
  if (role === 'owner') {
    // Transfer ownership: the current owner becomes an editor.
    transaction(() => {
      db.prepare("UPDATE project_members SET role = 'editor' WHERE project_id = ? AND user_id = ?").run(project.id, req.user.id);
      db.prepare("UPDATE project_members SET role = 'owner' WHERE project_id = ? AND user_id = ?").run(project.id, req.params.userId);
      db.prepare('UPDATE projects SET owner_id = ? WHERE id = ?').run(req.params.userId, project.id);
    });
    for (const [uid, r] of [[req.user.id, 'editor'], [req.params.userId, 'owner']]) {
      setConnectionRole(project.id, uid, r);
      broadcast(project.id, { type: 'role', userId: uid, role: r });
    }
    return res.json({ ok: true });
  }
  if (!SHAREABLE_ROLES.includes(role)) throw new HttpError(400, 'Invalid role.');
  if (target.role === 'owner') throw new HttpError(400, 'Transfer ownership to someone else first.');
  db.prepare('UPDATE project_members SET role = ? WHERE project_id = ? AND user_id = ?').run(role, project.id, req.params.userId);
  disconnectUser(project.id, req.params.userId); // their editors reconnect with the new permissions
  setConnectionRole(project.id, req.params.userId, role);
  broadcast(project.id, { type: 'role', userId: req.params.userId, role });
  res.json({ ok: true });
});

projectsRouter.delete('/:id/members/:userId', (req, res) => {
  const { project } = load(req, 'owner');
  if (req.params.userId === req.user.id) throw new HttpError(400, 'You own this project.');
  db.prepare("DELETE FROM project_members WHERE project_id = ? AND user_id = ? AND role != 'owner'").run(project.id, req.params.userId);
  disconnectUser(project.id, req.params.userId);
  kickUser(project.id, req.params.userId, 'your access was removed');
  res.json({ ok: true });
});

projectsRouter.delete('/:id/invites/:inviteId', (req, res) => {
  const { project } = load(req, 'owner');
  db.prepare('DELETE FROM project_invites WHERE id = ? AND project_id = ?').run(req.params.inviteId, project.id);
  res.json({ ok: true });
});

projectsRouter.post('/:id/links', (req, res) => {
  const { project } = load(req, 'owner');
  if (!SHAREABLE_ROLES.includes(req.body.role)) throw new HttpError(400, 'Invalid role.');
  const token = crypto.randomBytes(18).toString('base64url');
  db.prepare('INSERT INTO share_links (token, project_id, role, created_by, created_at) VALUES (?, ?, ?, ?, ?)')
    .run(token, project.id, req.body.role, req.user.id, now());
  res.json({ token, role: req.body.role });
});

projectsRouter.delete('/:id/links/:token', (req, res) => {
  const { project } = load(req, 'owner');
  db.prepare('DELETE FROM share_links WHERE token = ? AND project_id = ?').run(req.params.token, project.id);
  res.json({ ok: true });
});

// ---------------------------------------------------------------------------- files

projectsRouter.get('/:id/files', (req, res) => {
  const { project } = load(req, 'viewer');
  res.json({ files: listTree(project.id), mainFile: project.main_file });
});

projectsRouter.post('/:id/files', (req, res) => {
  const { project } = load(req, 'editor');
  const rel = cleanPath(req.body.path);
  const abs = absFile(project.id, rel);
  if (fs.existsSync(abs)) throw new HttpError(409, 'Something with that name already exists.');
  if (req.body.type === 'dir') fs.mkdirSync(abs, { recursive: true });
  else writeFileAtomic(abs, typeof req.body.content === 'string' ? req.body.content : '');
  treeChanged(project.id, { created: rel }, req.user.id);
  res.json({ ok: true, path: rel });
});

projectsRouter.get('/:id/file', (req, res) => {
  const { project } = load(req, 'viewer');
  const rel = cleanPath(req.query.path);
  const abs = absFile(project.id, rel);
  if (!fs.existsSync(abs) || !fs.statSync(abs).isFile()) throw new HttpError(404, 'File not found.');
  res.set('Cache-Control', 'no-store');
  res.set('Content-Security-Policy', "default-src 'none'; img-src 'self'; style-src 'unsafe-inline'; sandbox");
  res.set('X-Content-Type-Options', 'nosniff');
  if (req.query.download) res.attachment(path.basename(rel));
  if (isTextPath(rel) && !req.query.raw) return res.type('text/plain; charset=utf-8').send(readText(project.id, rel));
  res.sendFile(abs);
});

projectsRouter.put('/:id/file', rawBody, (req, res) => {
  const { project } = load(req, 'editor');
  const rel = cleanPath(req.query.path);
  const data = Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0);
  if (dirSize(filesDir(project.id)) + data.length > MAX_PROJECT_BYTES) throw new HttpError(413, 'Project is over the size limit.');
  const abs = absFile(project.id, rel);
  if (fs.existsSync(abs) && fs.statSync(abs).isDirectory()) throw new HttpError(409, 'A folder with that name exists.');
  if (isTextPath(rel)) {
    if (!fs.existsSync(abs)) writeFileAtomic(abs, '');
    setText(project.id, rel, data.toString('utf8')); // live-updates anyone editing it
  } else {
    writeFileAtomic(abs, data);
  }
  treeChanged(project.id, { updated: rel }, req.user.id);
  res.json({ ok: true, path: rel });
});

projectsRouter.post('/:id/move', (req, res) => {
  const { project } = load(req, 'editor');
  const from = cleanPath(req.body.from);
  const to = cleanPath(req.body.to);
  if (from === to) return res.json({ ok: true });
  if (to.startsWith(from + '/')) throw new HttpError(400, 'Cannot move a folder inside itself.');
  const a = absFile(project.id, from);
  const b = absFile(project.id, to);
  if (!fs.existsSync(a)) throw new HttpError(404, 'Not found.');
  if (fs.existsSync(b)) throw new HttpError(409, 'Something with that name already exists.');
  closeRooms(project.id, from, 'file moved');
  fs.mkdirSync(path.dirname(b), { recursive: true });
  fs.renameSync(a, b);
  moveYdocState(project.id, from, to);
  moveComments(project.id, from, to);
  if (project.main_file === from || project.main_file.startsWith(from + '/')) {
    const newMain = to + project.main_file.slice(from.length);
    db.prepare('UPDATE projects SET main_file = ? WHERE id = ?').run(newMain, project.id);
    broadcast(project.id, { type: 'project', project: { mainFile: newMain } });
  }
  treeChanged(project.id, { renamed: { from, to } }, req.user.id);
  res.json({ ok: true });
});

projectsRouter.delete('/:id/file', (req, res) => {
  const { project } = load(req, 'editor');
  const rel = cleanPath(req.query.path);
  const abs = absFile(project.id, rel);
  if (!fs.existsSync(abs)) throw new HttpError(404, 'Not found.');
  closeRooms(project.id, rel, 'file deleted');
  fs.rmSync(abs, { recursive: true, force: true });
  removeYdocState(project.id, rel);
  deleteComments(project.id, rel);
  treeChanged(project.id, { deleted: rel }, req.user.id);
  res.json({ ok: true });
});

// Files, settings, comments and history, for importing into another RooTeX server.
projectsRouter.get('/:id/archive.zip', (req, res) => {
  const { project } = load(req, 'editor');
  const safeName = project.name.replace(/[^\w.-]+/g, '_') || 'project';
  res.attachment(`${safeName}.rootex.zip`).type('application/zip');
  streamProjectArchive(project, res);
});

projectsRouter.get('/:id/download.zip', (req, res) => {
  const { project } = load(req, 'viewer');
  flushProject(project.id);
  const zip = new AdmZip();
  for (const f of listTree(project.id)) {
    if (f.type === 'file') zip.addFile(f.path, fs.readFileSync(absFile(project.id, f.path)));
  }
  const safeName = project.name.replace(/[^\w.-]+/g, '_').slice(0, 60) || 'project';
  res.attachment(`${safeName}.zip`).type('application/zip').send(zip.toBuffer());
});

// ---------------------------------------------------------------------------- compile & output

projectsRouter.post('/:id/compile', async (req, res) => {
  const { project } = load(req, 'viewer');
  broadcast(project.id, { type: 'compiling', by: { id: req.user.id, name: req.user.name } });
  const result = await compileProject(project, { clean: !!req.body?.clean });
  const ts = now();
  broadcast(project.id, {
    type: 'compiled',
    by: { id: req.user.id, name: req.user.name },
    status: result.status, pdf: result.pdf, ts,
  });
  res.json({ ...result, ts });
});

projectsRouter.get('/:id/output/:kind', (req, res) => {
  const { project } = load(req, 'viewer');
  const files = { pdf: 'output.pdf', log: 'output.log' };
  const name = files[req.params.kind];
  if (!name) throw new HttpError(404, 'Unknown output.');
  const abs = path.join(outputDir(project.id), name);
  if (!fs.existsSync(abs)) throw new HttpError(404, 'Not compiled yet.');
  res.set('Cache-Control', 'no-store');
  if (req.query.download) res.attachment(`${project.name.replace(/[^\w.-]+/g, '_') || 'output'}.${req.params.kind}`);
  if (req.params.kind === 'log') return res.type('text/plain; charset=latin1').send(fs.readFileSync(abs, 'latin1'));
  res.type('application/pdf').sendFile(abs);
});

// Labels, bibliography keys and the project's own commands and environments, for autocompletion.
projectsRouter.get('/:id/symbols', (req, res) => {
  const { project } = load(req, 'viewer');
  const labels = [];
  const citations = [];
  const commands = [];
  const environments = [];
  for (const f of listTree(project.id)) {
    if (f.type !== 'file' || f.size > 2_000_000) continue;
    if (f.path.endsWith('.tex')) {
      const text = readText(project.id, f.path);
      for (const m of text.matchAll(/\\label\{([^}]+)\}/g)) labels.push({ label: m[1], file: f.path });
      // the project's own commands and environments, for autocompletion
      for (const m of text.matchAll(/\\(?:newcommand|renewcommand|providecommand|DeclareMathOperator|DeclareRobustCommand)\*?\s*\{?\\([a-zA-Z@]+)\}?\s*(?:\[(\d)\])?(\[[^\]]*\])?/g)) {
        commands.push({ name: m[1], args: Number(m[2] || 0) - (m[3] ? 1 : 0), optional: !!m[3], file: f.path });
      }
      for (const m of text.matchAll(/\\def\s*\\([a-zA-Z@]+)(#\d)*/g)) commands.push({ name: m[1], args: m[2] ? (m[0].match(/#/g) || []).length : 0, file: f.path });
      for (const m of text.matchAll(/\\(?:newenvironment|renewenvironment|newtheorem|declaretheorem)\*?\s*\{([^}]+)\}/g)) environments.push({ name: m[1].trim(), file: f.path });
    } else if (f.path.endsWith('.bib')) {
      const text = readText(project.id, f.path);
      for (const m of text.matchAll(/@(\w+)\s*\{\s*([^,\s]+)\s*,([\s\S]*?)(?=\n\s*@|$)/g)) {
        if (/^(comment|string|preamble)$/i.test(m[1])) continue;
        const title = m[3].match(/title\s*=\s*[{"]+([^}"]+)/i)?.[1];
        const author = m[3].match(/author\s*=\s*[{"]+([^}"]+)/i)?.[1];
        citations.push({ key: m[2], type: m[1].toLowerCase(), title, author, file: f.path });
      }
    }
  }
  res.json({ labels, citations, commands, environments });
});

projectsRouter.get('/:id/chat', (req, res) => {
  const { project } = load(req, 'viewer');
  const rows = db.prepare(
    `SELECT c.id, c.body, c.created_at AS createdAt, u.id AS userId, u.name AS userName
     FROM chat_messages c LEFT JOIN users u ON u.id = c.user_id
     WHERE c.project_id = ? ORDER BY c.id DESC LIMIT 200`
  ).all(project.id).reverse();
  res.json({
    messages: rows.map((r) => ({
      id: r.id, body: r.body, createdAt: r.createdAt,
      user: { id: r.userId, name: r.userName || 'Former member', color: userColor(r.userId || '') },
    })),
  });
});

// ---------------------------------------------------------------------------- history

projectsRouter.get('/:id/history', (req, res) => {
  const { project } = load(req, 'viewer');
  res.json({ snapshots: listSnapshots(project.id) });
});

projectsRouter.post('/:id/history', (req, res) => {
  const { project } = load(req, 'editor');
  const label = String(req.body.label || '').trim().slice(0, 120) || null;
  const snap = takeSnapshot(project.id, { kind: 'manual', label, userId: req.user.id, authors: [req.user.id] });
  broadcast(project.id, { type: 'history' });
  res.json({ id: snap.id });
});

projectsRouter.patch('/:id/history/:sid', (req, res) => {
  const { project } = load(req, 'editor');
  const snap = getSnapshot(project.id, req.params.sid);
  if (!snap) throw new HttpError(404, 'Version not found.');
  const label = String(req.body.label || '').trim().slice(0, 120) || null;
  db.prepare('UPDATE snapshots SET label = ? WHERE id = ?').run(label, snap.id);
  broadcast(project.id, { type: 'history' });
  res.json({ ok: true });
});

// Files of a version, with what changed compared to the version before it (or to now).
projectsRouter.get('/:id/history/:sid/files', (req, res) => {
  const { project } = load(req, 'viewer');
  const snap = getSnapshot(project.id, req.params.sid);
  if (!snap) throw new HttpError(404, 'Version not found.');
  const manifest = JSON.parse(snap.manifest);
  const prev = previousSnapshot(project.id, snap.id);
  const changes = compareManifests(project.id, prev ? JSON.parse(prev.manifest) : {}, manifest);
  res.json({
    files: Object.keys(manifest).sort().map((p) => ({ path: p, text: isTextPath(p) })),
    changes: changes.files,
    previousId: prev?.id ?? null,
  });
});

// What would change if this version were restored (version vs. the project right now).
projectsRouter.get('/:id/history/:sid/compare-current', (req, res) => {
  const { project } = load(req, 'viewer');
  const snap = getSnapshot(project.id, req.params.sid);
  if (!snap) throw new HttpError(404, 'Version not found.');
  res.json({ changes: compareManifests(project.id, JSON.parse(snap.manifest), currentManifest(project.id)).files });
});

projectsRouter.get('/:id/history/:sid/file', (req, res) => {
  const { project } = load(req, 'viewer');
  const snap = getSnapshot(project.id, req.params.sid);
  if (!snap) throw new HttpError(404, 'Version not found.');
  const rel = cleanPath(req.query.path);
  const sha = JSON.parse(snap.manifest)[rel];
  if (!sha) return res.status(404).json({ error: 'File not in this version.' });
  const data = readBlob(project.id, sha);
  res.set('Cache-Control', 'private, max-age=31536000, immutable');
  res.set('Content-Security-Policy', "default-src 'none'; img-src 'self'; style-src 'unsafe-inline'; sandbox");
  if (req.query.download) res.attachment(path.basename(rel));
  if (isTextPath(rel)) return res.type('text/plain; charset=utf-8').send(data.toString('utf8'));
  res.type(path.extname(rel) || 'application/octet-stream').send(data);
});

projectsRouter.get('/:id/history/:sid/download.zip', (req, res) => {
  const { project } = load(req, 'viewer');
  const snap = getSnapshot(project.id, req.params.sid);
  if (!snap) throw new HttpError(404, 'Version not found.');
  const zip = new AdmZip();
  for (const [p, sha] of Object.entries(JSON.parse(snap.manifest))) zip.addFile(p, readBlob(project.id, sha));
  const stamp = new Date(snap.created_at).toISOString().slice(0, 16).replace(/[T:]/g, '-');
  res.attachment(`${project.name.replace(/[^\w.-]+/g, '_') || 'project'}-${stamp}.zip`).type('application/zip').send(zip.toBuffer());
});

projectsRouter.post('/:id/history/:sid/restore', (req, res) => {
  const { project } = load(req, 'editor');
  const snap = getSnapshot(project.id, req.params.sid);
  if (!snap) throw new HttpError(404, 'Version not found.');
  const onlyPath = req.body?.path ? cleanPath(req.body.path) : null;
  const changed = restoreSnapshot(project.id, snap, { userId: req.user.id, onlyPath });
  treeChanged(project.id, { restored: changed });
  broadcast(project.id, { type: 'history' });
  res.json({ changed });
});

// ---------------------------------------------------------------------------- word count & grammar

projectsRouter.get('/:id/wordcount', (req, res) => {
  const { project } = load(req, 'viewer');
  const saved = wcSettings(project);
  const counted = typeof req.query.counted === 'string' ? req.query.counted.split(',').filter(Boolean) : saved.counted;
  const unit = ['words', 'chars', 'chars_ws'].includes(req.query.unit) ? req.query.unit : saved.unit;
  const report = countProject(project, { counted, unit, audit: req.query.audit === '1' });
  report.limit = saved.limit;
  const stem = `${project.name.replace(/[^\w.-]+/g, '_') || 'project'}-wordcount`;
  if (req.query.format === 'csv') return res.attachment(`${stem}.csv`).type('text/csv').send(renderCsv(report));
  if (req.query.download) return res.attachment(`${stem}.json`).type('application/json').send(JSON.stringify(report, null, 2));
  res.json(report);
});

projectsRouter.post('/:id/grammar', async (req, res) => {
  const { project } = load(req, 'editor');
  const language = req.body.language || project.spell_lang || detectLanguage(project.id, project.main_file) || 'en-US';
  res.json({ matches: await checkGrammar(req.user, { data: req.body.data, language }) });
});

// ---------------------------------------------------------------------------- outline & SyncTeX

projectsRouter.get('/:id/outline', (req, res) => {
  const { project } = load(req, 'viewer');
  res.json({ outline: buildOutline(project.id, project.main_file), mainFile: project.main_file });
});

// ------------------------------------------------------------------ slides studio
projectsRouter.get('/:id/slides/map', async (req, res) => {
  const { project } = load(req, 'viewer');
  res.json(await slideMap(project));
});

projectsRouter.post('/:id/slides/preview', async (req, res) => {
  const { project } = load(req, 'viewer');
  const { pdf, errors } = await previewFrame(project, { index: Number(req.body.index) || 0, design: req.body.design || {} });
  if (!pdf) return res.status(422).json({ errors });
  res.set('X-Rootex-Errors', encodeURIComponent(JSON.stringify(errors)));
  res.set('Cache-Control', 'no-store');
  res.type('application/pdf').send(pdf);
});

projectsRouter.get('/:id/sync/pdf', async (req, res) => {
  const { project } = load(req, 'viewer');
  const file = cleanPath(req.query.file);
  const line = Math.max(1, Number(req.query.line) || 1);
  res.json({ boxes: await forwardSearch(project.id, file, line, Number(req.query.column) || 0) });
});

projectsRouter.get('/:id/sync/code', async (req, res) => {
  const { project } = load(req, 'viewer');
  const page = Number(req.query.page);
  const x = Number(req.query.x);
  const y = Number(req.query.y);
  if (!(page > 0) || !Number.isFinite(x) || !Number.isFinite(y)) throw new HttpError(400, 'Bad position.');
  const hit = await reverseSearch(project.id, page, x, y);
  res.json({ hit: hit && fs.existsSync(absFile(project.id, hit.file)) ? hit : null });
});

// ---------------------------------------------------------------------------- joining by link

export const joinRouter = express.Router();
joinRouter.use(requireUser);

joinRouter.get('/:token', (req, res) => {
  const link = db.prepare(
    'SELECT l.role, p.id, p.name FROM share_links l JOIN projects p ON p.id = l.project_id WHERE l.token = ?'
  ).get(req.params.token);
  if (!link) throw new HttpError(404, 'This link is invalid or has been revoked.');
  const m = db.prepare('SELECT role FROM project_members WHERE project_id = ? AND user_id = ?').get(link.id, req.user.id);
  res.json({ project: { id: link.id, name: link.name }, role: link.role, currentRole: m?.role || null });
});

joinRouter.post('/:token', (req, res) => {
  const link = db.prepare('SELECT * FROM share_links WHERE token = ?').get(req.params.token);
  if (!link) throw new HttpError(404, 'This link is invalid or has been revoked.');
  const m = db.prepare('SELECT role FROM project_members WHERE project_id = ? AND user_id = ?').get(link.project_id, req.user.id);
  if (!m) {
    db.prepare('INSERT INTO project_members (project_id, user_id, role, added_at) VALUES (?, ?, ?, ?)')
      .run(link.project_id, req.user.id, link.role, now());
  } else if (ROLE_RANK[link.role] > ROLE_RANK[m.role]) {
    db.prepare('UPDATE project_members SET role = ? WHERE project_id = ? AND user_id = ?').run(link.role, link.project_id, req.user.id);
  }
  res.json({ projectId: link.project_id });
});
