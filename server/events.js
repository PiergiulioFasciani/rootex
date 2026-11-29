// Per-project event channel (JSON over WebSocket): who's online, chat, file-tree changes,
// compile results, settings and membership changes.
import { db, now } from './db.js';
import { userColor } from './util.js';

const hubs = new Map(); // projectId -> Set<{ ws, user, role }>

function presence(projectId) {
  const seen = new Map();
  for (const c of hubs.get(projectId) || []) {
    const prev = seen.get(c.user.id);
    seen.set(c.user.id, {
      id: c.user.id, name: c.user.name, color: userColor(c.user.id), role: c.role,
      file: c.file ?? prev?.file ?? null,
    });
  }
  return [...seen.values()];
}

export function broadcast(projectId, message, exceptWs = null) {
  const data = JSON.stringify(message);
  for (const c of hubs.get(projectId) || []) {
    if (c.ws !== exceptWs && c.ws.readyState === 1) c.ws.send(data);
  }
}

export function sendToUser(projectId, userId, message) {
  const data = JSON.stringify(message);
  for (const c of hubs.get(projectId) || []) if (c.user.id === userId && c.ws.readyState === 1) c.ws.send(data);
}

/** Update a connected user's role in place (keeps their socket alive). */
export function setConnectionRole(projectId, userId, role) {
  for (const c of hubs.get(projectId) || []) if (c.user.id === userId) c.role = role;
  broadcast(projectId, { type: 'presence', users: presence(projectId) });
}

export function kickUser(projectId, userId, reason = 'access removed') {
  for (const c of [...(hubs.get(projectId) || [])]) {
    if (c.user.id === userId) {
      if (c.ws.readyState === 1) c.ws.send(JSON.stringify({ type: 'kicked', reason }));
      c.ws.close(4003, reason);
    }
  }
}

export function closeProject(projectId, reason = 'project deleted') {
  for (const c of [...(hubs.get(projectId) || [])]) {
    if (c.ws.readyState === 1) c.ws.send(JSON.stringify({ type: 'kicked', reason }));
    c.ws.close(4004, reason);
  }
  hubs.delete(projectId);
}

export function handleEventsConnection(ws, { projectId, user, role }) {
  if (!hubs.has(projectId)) hubs.set(projectId, new Set());
  const conn = { ws, user, role, file: null };
  hubs.get(projectId).add(conn);
  broadcast(projectId, { type: 'presence', users: presence(projectId) });

  ws.on('message', (raw) => {
    let msg;
    try { msg = JSON.parse(raw.toString()); } catch { return; }
    if (msg.type === 'chat' && typeof msg.body === 'string') {
      const body = msg.body.trim().slice(0, 4000);
      if (!body) return;
      const ts = now();
      const { lastInsertRowid } = db.prepare(
        'INSERT INTO chat_messages (project_id, user_id, body, created_at) VALUES (?, ?, ?, ?)'
      ).run(projectId, user.id, body, ts);
      broadcast(projectId, {
        type: 'chat',
        message: { id: Number(lastInsertRowid), body, createdAt: ts, user: { id: user.id, name: user.name, color: userColor(user.id) } },
      });
    } else if (msg.type === 'open-file') {
      conn.file = typeof msg.path === 'string' ? msg.path.slice(0, 500) : null;
      broadcast(projectId, { type: 'presence', users: presence(projectId) });
    }
  });

  const cleanup = () => {
    const set = hubs.get(projectId);
    if (!set || !set.delete(conn)) return;
    if (set.size === 0) hubs.delete(projectId);
    else broadcast(projectId, { type: 'presence', users: presence(projectId) });
  };
  ws.on('close', cleanup);
  ws.on('error', cleanup);
}
