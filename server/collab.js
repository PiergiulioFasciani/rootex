// Real-time collaboration for text files, using Yjs (a CRDT) over WebSockets.
// One "room" per open file. The server holds the authoritative Y.Doc, relays updates and
// cursor/selection "awareness" between clients, and persists both the plain text (for
// compiling and zipping) and the CRDT state (so reconnecting clients merge cleanly).
import fs from 'node:fs';
import path from 'node:path';
import * as Y from 'yjs';
import * as syncProtocol from 'y-protocols/sync';
import * as awarenessProtocol from 'y-protocols/awareness';
import * as encoding from 'lib0/encoding';
import * as decoding from 'lib0/decoding';
import { absFile, absYdoc, writeFileAtomic } from './storage.js';

const MSG_SYNC = 0;
const MSG_AWARENESS = 1;
const SAVE_DEBOUNCE_MS = 800;
const SAVE_MAX_WAIT_MS = 5000;
const IDLE_CLOSE_MS = 30_000;

const rooms = new Map(); // `${projectId}\u0000${path}` -> Room
const roomKey = (projectId, p) => `${projectId}\u0000${p}`;

let onDocChange = () => {};
/** Register a callback fired (projectId, path, userId) whenever a document changes. */
export function setDocChangeListener(fn) { onDocChange = fn; }

class Room {
  constructor(projectId, filePath) {
    this.projectId = projectId;
    this.path = filePath;
    this.doc = new Y.Doc();
    this.text = this.doc.getText('content');
    this.awareness = new awarenessProtocol.Awareness(this.doc);
    this.awareness.setLocalState(null);
    this.conns = new Map(); // ws -> { user, access: edit | suggest | read, clientIds: Set }
    this.dirty = false;
    this.saveTimer = null;
    this.firstDirtyAt = 0;
    this.closeTimer = null;
    const adoptedDisk = this.load();

    this.doc.on('update', (update, origin) => {
      const encoder = encoding.createEncoder();
      encoding.writeVarUint(encoder, MSG_SYNC);
      syncProtocol.writeUpdate(encoder, update);
      this.broadcast(encoding.toUint8Array(encoder));
      this.scheduleSave();
      const userId = origin && this.conns.get(origin)?.user.id;
      onDocChange(this.projectId, this.path, userId);
    });

    this.awareness.on('update', ({ added, updated, removed }, origin) => {
      const changed = added.concat(updated, removed);
      const meta = origin && this.conns.get(origin);
      if (meta) {
        for (const id of added) meta.clientIds.add(id);
        for (const id of removed) meta.clientIds.delete(id);
      }
      const encoder = encoding.createEncoder();
      encoding.writeVarUint(encoder, MSG_AWARENESS);
      encoding.writeVarUint8Array(encoder, awarenessProtocol.encodeAwarenessUpdate(this.awareness, changed));
      this.broadcast(encoding.toUint8Array(encoder));
    });

    // Persist immediately if we adopted an external change, so the CRDT state on disk
    // always matches the text file (otherwise reconnecting clients could duplicate text).
    if (adoptedDisk) { this.dirty = true; this.save(); }
  }

  load() {
    const file = absFile(this.projectId, this.path);
    const disk = fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : '';
    const statePath = absYdoc(this.projectId, this.path);
    if (fs.existsSync(statePath)) {
      try { Y.applyUpdate(this.doc, fs.readFileSync(statePath)); } catch { /* corrupt state: rebuild below */ }
    }
    // If the file was changed outside the editor (upload, git, text editor), adopt the disk
    // version as an edit on top of the CRDT history so connected clients stay consistent.
    if (this.text.toString() === disk) return false;
    replaceText(this.doc, this.text, disk, 'disk');
    return true;
  }

  broadcast(message) {
    for (const ws of this.conns.keys()) send(ws, message);
  }

  scheduleSave() {
    if (!this.dirty) this.firstDirtyAt = Date.now();
    this.dirty = true;
    clearTimeout(this.saveTimer);
    const wait = Math.max(0, Math.min(SAVE_DEBOUNCE_MS, this.firstDirtyAt + SAVE_MAX_WAIT_MS - Date.now()));
    this.saveTimer = setTimeout(() => this.save(), wait);
  }

  save() {
    clearTimeout(this.saveTimer);
    if (!this.dirty) return;
    this.dirty = false;
    try {
      writeFileAtomic(absFile(this.projectId, this.path), this.text.toString());
      writeFileAtomic(absYdoc(this.projectId, this.path), Buffer.from(Y.encodeStateAsUpdate(this.doc)));
    } catch (err) {
      console.error(`[collab] failed to save ${this.projectId}/${this.path}:`, err.message);
    }
  }

  destroy(code = 1000, reason = '') {
    this.save();
    clearTimeout(this.closeTimer);
    for (const ws of this.conns.keys()) ws.close(code, reason);
    this.conns.clear();
    this.awareness.destroy();
    this.doc.destroy();
    rooms.delete(roomKey(this.projectId, this.path));
  }
}

/** Replace the content of a Y.Text with `next`, touching only the part that changed. */
function replaceText(doc, ytext, next, origin) {
  const prev = ytext.toString();
  if (prev === next) return;
  let start = 0;
  while (start < prev.length && start < next.length && prev[start] === next[start]) start++;
  let endPrev = prev.length;
  let endNext = next.length;
  while (endPrev > start && endNext > start && prev[endPrev - 1] === next[endNext - 1]) { endPrev--; endNext--; }
  doc.transact(() => {
    if (endPrev > start) ytext.delete(start, endPrev - start);
    if (endNext > start) ytext.insert(start, next.slice(start, endNext));
  }, origin);
}

function send(ws, message) {
  if (ws.readyState !== 1) return;
  try { ws.send(message); } catch { ws.close(); }
}

function getRoom(projectId, filePath) {
  const key = roomKey(projectId, filePath);
  let room = rooms.get(key);
  if (!room) {
    room = new Room(projectId, filePath);
    rooms.set(key, room);
  }
  clearTimeout(room.closeTimer);
  return room;
}

function scheduleIdleClose(room) {
  clearTimeout(room.closeTimer);
  room.save();
  room.closeTimer = setTimeout(() => {
    if (room.conns.size === 0) room.destroy();
  }, IDLE_CLOSE_MS);
}

/** Attach an authenticated WebSocket to the room for one file. */
export function handleDocConnection(ws, { projectId, filePath, user, access = 'edit' }) {
  const room = getRoom(projectId, filePath);
  room.conns.set(ws, { user, access, clientIds: new Set() });
  ws.binaryType = 'arraybuffer';

  ws.on('message', (data) => {
    try {
      const decoder = decoding.createDecoder(new Uint8Array(data));
      const type = decoding.readVarUint(decoder);
      if (type === MSG_SYNC) {
        const encoder = encoding.createEncoder();
        encoding.writeVarUint(encoder, MSG_SYNC);
        const syncType = decoding.readVarUint(decoder);
        const access = room.conns.get(ws)?.access;
        if (syncType === syncProtocol.messageYjsSyncStep1) {
          syncProtocol.readSyncStep1(decoder, encoder, room.doc);
        } else if (access === 'edit') {
          // Step 2 and incremental updates carry edits.
          syncProtocol.readSyncStep2(decoder, room.doc, ws);
        } else if (access === 'suggest') {
          // Reviewers may only make suggestions: check each change before accepting it.
          const update = decoding.readVarUint8Array(decoder);
          if (isOwnSuggestion(room.doc, update, room.conns.get(ws).user.id)) Y.applyUpdate(room.doc, update, ws);
          else {
            // The client's copy now differs from ours: make it start again from the server's copy.
            console.warn(`[collab] rejected a non-suggestion edit from reviewer ${room.conns.get(ws).user.id}`);
            ws.close(4009, 'Reviewers can only suggest changes');
            return;
          }
        }
        if (encoding.length(encoder) > 1) send(ws, encoding.toUint8Array(encoder));
      } else if (type === MSG_AWARENESS) {
        awarenessProtocol.applyAwarenessUpdate(room.awareness, decoding.readVarUint8Array(decoder), ws);
      }
    } catch (err) {
      console.error('[collab] bad message:', err.message);
    }
  });

  const cleanup = () => {
    const meta = room.conns.get(ws);
    if (!meta) return;
    room.conns.delete(ws);
    awarenessProtocol.removeAwarenessStates(room.awareness, [...meta.clientIds], null);
    if (room.conns.size === 0) scheduleIdleClose(room);
  };
  ws.on('close', cleanup);
  ws.on('error', cleanup);

  // Kick off sync: send our state vector (step 1) and current cursors.
  const encoder = encoding.createEncoder();
  encoding.writeVarUint(encoder, MSG_SYNC);
  syncProtocol.writeSyncStep1(encoder, room.doc);
  send(ws, encoding.toUint8Array(encoder));
  const states = room.awareness.getStates();
  if (states.size > 0) {
    const enc = encoding.createEncoder();
    encoding.writeVarUint(enc, MSG_AWARENESS);
    encoding.writeVarUint8Array(enc, awarenessProtocol.encodeAwarenessUpdate(room.awareness, [...states.keys()]));
    send(ws, encoding.toUint8Array(enc));
  }
}

/**
 * Does `update` only add or withdraw the reviewer's own suggestions? Allowed: inserting text that
 * is covered by an insertion suggestion of theirs, deleting text inside their own insertion
 * suggestions, and adding/removing their own suggestion records. Checked on a scratch copy.
 */
export function isOwnSuggestion(doc, update, userId) {
  const tmp = new Y.Doc();
  Y.applyUpdate(tmp, Y.encodeStateAsUpdate(doc));
  const text = tmp.getText('content');
  const map = tmp.getMap('suggestions');
  const abs = (rel) => {
    try { return Y.createAbsolutePositionFromRelativePosition(Y.createRelativePositionFromJSON(rel), tmp)?.index ?? null; } catch { return null; }
  };
  const ownInserts = () => [...map.values()].filter((s) => s?.kind === 'ins' && s.by === userId).map((s) => [abs(s.start), abs(s.end)]).filter(([a, b]) => a !== null && b !== null);
  const before = ownInserts();
  let ok = true;
  const inserted = [];
  text.observe((ev) => {
    let oldPos = 0;
    let newPos = 0;
    for (const op of ev.delta) {
      if (op.retain) { oldPos += op.retain; newPos += op.retain; } else if (op.insert) {
        const n = typeof op.insert === 'string' ? op.insert.length : 1;
        inserted.push([newPos, newPos + n]);
        newPos += n;
      } else if (op.delete) {
        if (!before.some(([a, b]) => a <= oldPos && oldPos + op.delete <= b)) ok = false;
        oldPos += op.delete;
      }
    }
  });
  map.observe((ev) => {
    ev.changes.keys.forEach((change, key) => {
      const now = map.get(key);
      if (change.action === 'delete' ? change.oldValue?.by !== userId : now?.by !== userId) ok = false;
    });
  });
  try { Y.applyUpdate(tmp, update); } catch { return false; }
  if (!ok) return false;
  const after = ownInserts();
  return inserted.every(([a, b]) => after.some(([x, y]) => x <= a && b <= y));
}

/** Write every unsaved document of a project to disk right now (before compiling/zipping). */
export function flushProject(projectId) {
  for (const room of rooms.values()) if (room.projectId === projectId) room.save();
}

/** Current text of a file: from memory if someone has it open, else from disk. */
export function readText(projectId, filePath) {
  const room = rooms.get(roomKey(projectId, filePath));
  if (room) return room.text.toString();
  const abs = absFile(projectId, filePath);
  return fs.existsSync(abs) ? fs.readFileSync(abs, 'utf8') : '';
}

/** Replace a text file's content (e.g. after an upload), live for anyone editing it. */
export function setText(projectId, filePath, content) {
  const room = getRoom(projectId, filePath);
  replaceText(room.doc, room.text, content, 'server');
  room.save();
  if (room.conns.size === 0) scheduleIdleClose(room);
}

/** Close rooms whose path is `prefix` or lies under folder `prefix` (rename/delete). */
export function closeRooms(projectId, prefix, reason = 'file moved') {
  for (const room of [...rooms.values()]) {
    if (room.projectId !== projectId) continue;
    if (prefix === null || room.path === prefix || room.path.startsWith(prefix + '/')) {
      room.destroy(4001, reason);
    }
  }
}

/** Drop a user's live connections to a project (after their role changes or is revoked). */
export function disconnectUser(projectId, userId) {
  for (const room of rooms.values()) {
    if (room.projectId !== projectId) continue;
    for (const [ws, meta] of room.conns) if (meta.user.id === userId) ws.close(4003, 'permissions changed');
  }
}

export function saveAll() {
  for (const room of rooms.values()) room.save();
}

/** Move CRDT state along with a renamed file/folder so history survives renames. */
export function moveYdocState(projectId, from, to) {
  const src = absYdoc(projectId, from);
  const srcDir = src.replace(/\.ystate$/, '');
  const dst = absYdoc(projectId, to);
  const dstDir = dst.replace(/\.ystate$/, '');
  for (const [a, b] of [[src, dst], [srcDir, dstDir]]) {
    if (fs.existsSync(a)) {
      fs.mkdirSync(path.dirname(b), { recursive: true });
      fs.renameSync(a, b);
    }
  }
}

export function removeYdocState(projectId, p) {
  const s = absYdoc(projectId, p);
  fs.rmSync(s, { force: true });
  fs.rmSync(s.replace(/\.ystate$/, ''), { recursive: true, force: true });
}

// Keep-alive so idle connections through proxies are not silently dropped.
export function startHeartbeat(wss) {
  const interval = setInterval(() => {
    for (const ws of wss.clients) {
      if (ws.isAlive === false) { ws.terminate(); continue; }
      ws.isAlive = false;
      try { ws.ping(); } catch { /* ignore */ }
    }
  }, 30_000);
  wss.on('connection', (ws) => {
    ws.isAlive = true;
    ws.on('pong', () => { ws.isAlive = true; });
  });
  wss.on('close', () => clearInterval(interval));
}

// ------------------------------------------------------------------ positions that follow edits

/** A comment-style anchor ({ start, end } as Yjs relative positions) for [from, to) of a file. */
export function anchorFor(projectId, filePath, from, to) {
  const room = getRoom(projectId, filePath);
  const len = room.text.length;
  const a = Math.max(0, Math.min(from, len));
  const b = Math.max(a, Math.min(to, len));
  const anchor = {
    start: Y.relativePositionToJSON(Y.createRelativePositionFromTypeIndex(room.text, a, 0)),
    end: Y.relativePositionToJSON(Y.createRelativePositionFromTypeIndex(room.text, b, -1)),
  };
  if (room.conns.size === 0) scheduleIdleClose(room);
  return anchor;
}

/** Where an anchor is now: { from, to } in the file's text, or null if its text is gone. */
export function rangeOf(projectId, filePath, anchor) {
  const room = getRoom(projectId, filePath);
  const abs = (j) => {
    try { return Y.createAbsolutePositionFromRelativePosition(Y.createRelativePositionFromJSON(j), room.doc)?.index ?? null; } catch { return null; }
  };
  const from = abs(anchor?.start);
  const to = abs(anchor?.end);
  if (room.conns.size === 0) scheduleIdleClose(room);
  return from === null || to === null ? null : { from, to: Math.max(from, to) };
}
