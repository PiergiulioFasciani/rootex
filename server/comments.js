// Comment threads on passages of text. Anchors are Yjs relative positions (computed by the
// client against the file's shared document), so a comment stays on its passage while people
// edit around it. Reviewers and up can comment; anyone who can comment can resolve.
import { db, newId, now, transaction } from './db.js';
import { HttpError, userColor } from './util.js';
import { broadcast } from './events.js';
import { mailEnabled, sendMailQuietly, baseUrl, commentMessage } from './mail.js';

const MAX_BODY = 5000;

function cleanBody(body) {
  const b = String(body ?? '').trim();
  if (!b) throw new HttpError(400, 'Write something first.');
  if (b.length > MAX_BODY) throw new HttpError(400, `Comments are limited to ${MAX_BODY} characters.`);
  return b;
}

function cleanAnchor(anchor) {
  if (!anchor || typeof anchor !== 'object' || !anchor.start || !anchor.end) throw new HttpError(400, 'Missing the commented passage.');
  const json = JSON.stringify({ start: anchor.start, end: anchor.end });
  if (json.length > 2000) throw new HttpError(400, 'Invalid anchor.');
  return json;
}

const person = (id, name) => (id ? { id, name: name || 'Former member', color: userColor(id) } : { id: null, name: 'Former member', color: '#888' });

export function listThreads(projectId) {
  const threads = db.prepare(
    `SELECT t.*, u.name AS author_name, r.name AS resolver_name FROM comment_threads t
     LEFT JOIN users u ON u.id = t.created_by LEFT JOIN users r ON r.id = t.resolved_by
     WHERE t.project_id = ? ORDER BY t.created_at`
  ).all(projectId);
  const messages = db.prepare(
    `SELECT m.*, u.name AS author_name FROM comment_messages m
     JOIN comment_threads t ON t.id = m.thread_id LEFT JOIN users u ON u.id = m.user_id
     WHERE t.project_id = ? ORDER BY m.created_at`
  ).all(projectId);
  const byThread = new Map();
  for (const m of messages) {
    if (!byThread.has(m.thread_id)) byThread.set(m.thread_id, []);
    byThread.get(m.thread_id).push({ id: m.id, author: person(m.user_id, m.author_name), body: m.body, createdAt: m.created_at, editedAt: m.edited_at });
  }
  return threads.map((t) => ({
    id: t.id, path: t.path, anchor: JSON.parse(t.anchor), quote: t.quote,
    author: person(t.created_by, t.author_name), createdAt: t.created_at,
    resolved: t.resolved_at ? { at: t.resolved_at, by: person(t.resolved_by, t.resolver_name) } : null,
    messages: byThread.get(t.id) || [],
  }));
}

const changed = (projectId, threadId, by) => broadcast(projectId, { type: 'comments', threadId, by });

function threadOf(projectId, threadId) {
  const t = db.prepare('SELECT * FROM comment_threads WHERE id = ? AND project_id = ?').get(threadId, projectId);
  if (!t) throw new HttpError(404, 'That comment no longer exists.');
  return t;
}

/** Email the other people in a thread about a new reply (if email is on). */
function notifyThread(req, project, thread, fromUser, body) {
  if (!mailEnabled()) return;
  const people = db.prepare(
    `SELECT DISTINCT u.* FROM comment_messages m JOIN users u ON u.id = m.user_id
     JOIN project_members pm ON pm.user_id = u.id AND pm.project_id = ?
     WHERE m.thread_id = ? AND u.id != ? AND u.disabled = 0`
  ).all(project.id, thread.id, fromUser.id);
  for (const u of people) {
    sendMailQuietly(commentMessage({ to: u.email, from: fromUser.name, project: project.name, quote: thread.quote, body, url: `${baseUrl(req)}/project/${project.id}?comment=${thread.id}` }));
  }
}

export function commentRoutes(router, load) {
  router.get('/:id/comments', (req, res) => {
    const { project } = load(req, 'viewer');
    res.json({ threads: listThreads(project.id) });
  });

  router.post('/:id/comments', (req, res) => {
    const { project } = load(req, 'reviewer');
    const path = String(req.body.path || '');
    if (!path) throw new HttpError(400, 'Missing file.');
    const anchor = cleanAnchor(req.body.anchor);
    const body = cleanBody(req.body.body);
    const quote = String(req.body.quote || '').slice(0, 300);
    const id = newId();
    transaction(() => {
      db.prepare('INSERT INTO comment_threads (id, project_id, path, anchor, quote, created_by, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)')
        .run(id, project.id, path, anchor, quote, req.user.id, now());
      db.prepare('INSERT INTO comment_messages (id, thread_id, user_id, body, created_at) VALUES (?, ?, ?, ?, ?)').run(newId(), id, req.user.id, body, now());
    });
    changed(project.id, id, req.user.id);
    res.json({ thread: listThreads(project.id).find((t) => t.id === id) });
  });

  router.post('/:id/comments/:tid/replies', (req, res) => {
    const { project } = load(req, 'reviewer');
    const thread = threadOf(project.id, req.params.tid);
    const body = cleanBody(req.body.body);
    db.prepare('INSERT INTO comment_messages (id, thread_id, user_id, body, created_at) VALUES (?, ?, ?, ?, ?)').run(newId(), thread.id, req.user.id, body, now());
    if (thread.resolved_at) db.prepare('UPDATE comment_threads SET resolved_at = NULL, resolved_by = NULL WHERE id = ?').run(thread.id); // a reply reopens
    notifyThread(req, project, thread, req.user, body);
    changed(project.id, thread.id, req.user.id);
    res.json({ ok: true });
  });

  router.patch('/:id/comments/:tid', (req, res) => {
    const { project } = load(req, 'reviewer');
    const thread = threadOf(project.id, req.params.tid);
    if (req.body.resolved !== undefined) {
      db.prepare('UPDATE comment_threads SET resolved_at = ?, resolved_by = ? WHERE id = ?')
        .run(req.body.resolved ? now() : null, req.body.resolved ? req.user.id : null, thread.id);
    }
    if (req.body.anchor !== undefined) { // re-anchoring after the passage was deleted and retyped
      db.prepare('UPDATE comment_threads SET anchor = ? WHERE id = ?').run(cleanAnchor(req.body.anchor), thread.id);
    }
    changed(project.id, thread.id, req.user.id);
    res.json({ ok: true });
  });

  router.delete('/:id/comments/:tid', (req, res) => {
    const { project, role } = load(req, 'reviewer');
    const thread = threadOf(project.id, req.params.tid);
    if (thread.created_by !== req.user.id && !['owner', 'editor'].includes(role)) throw new HttpError(403, 'Only the author or an editor can delete this comment.');
    db.prepare('DELETE FROM comment_threads WHERE id = ?').run(thread.id);
    changed(project.id, thread.id, req.user.id);
    res.json({ ok: true });
  });

  router.patch('/:id/comments/:tid/messages/:mid', (req, res) => {
    const { project } = load(req, 'reviewer');
    const thread = threadOf(project.id, req.params.tid);
    const msg = db.prepare('SELECT * FROM comment_messages WHERE id = ? AND thread_id = ?').get(req.params.mid, thread.id);
    if (!msg) throw new HttpError(404, 'Not found.');
    if (msg.user_id !== req.user.id) throw new HttpError(403, 'You can only edit your own comments.');
    db.prepare('UPDATE comment_messages SET body = ?, edited_at = ? WHERE id = ?').run(cleanBody(req.body.body), now(), msg.id);
    changed(project.id, thread.id, req.user.id);
    res.json({ ok: true });
  });

  router.delete('/:id/comments/:tid/messages/:mid', (req, res) => {
    const { project, role } = load(req, 'reviewer');
    const thread = threadOf(project.id, req.params.tid);
    const msg = db.prepare('SELECT * FROM comment_messages WHERE id = ? AND thread_id = ?').get(req.params.mid, thread.id);
    if (!msg) throw new HttpError(404, 'Not found.');
    if (msg.user_id !== req.user.id && !['owner', 'editor'].includes(role)) throw new HttpError(403, 'You can only delete your own comments.');
    db.prepare('DELETE FROM comment_messages WHERE id = ?').run(msg.id);
    if (!db.prepare('SELECT 1 FROM comment_messages WHERE thread_id = ?').get(thread.id)) db.prepare('DELETE FROM comment_threads WHERE id = ?').run(thread.id);
    changed(project.id, thread.id, req.user.id);
    res.json({ ok: true });
  });
}

/** Keep comments attached when files move; drop them when files are deleted. */
export function moveComments(projectId, from, to) {
  for (const t of db.prepare('SELECT id, path FROM comment_threads WHERE project_id = ? AND (path = ? OR path LIKE ?)').all(projectId, from, `${from}/%`)) {
    db.prepare('UPDATE comment_threads SET path = ? WHERE id = ?').run(to + t.path.slice(from.length), t.id);
  }
}
export function deleteComments(projectId, rel) {
  db.prepare('DELETE FROM comment_threads WHERE project_id = ? AND (path = ? OR path LIKE ?)').run(projectId, rel, `${rel}/%`);
}
