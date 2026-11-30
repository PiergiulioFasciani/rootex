// Project-wide search and replace across all text files (live text, including unsaved edits).
import { Worker } from 'node:worker_threads';
import { listTree } from './storage.js';
import { readText, setText } from './collab.js';
import { takeSnapshot } from './history.js';
import { HttpError } from './util.js';

const TIMEOUT_MS = 4000;
const MAX_FILE = 2 * 1024 * 1024;

function cleanQuery(body) {
  const q = String(body.q ?? '');
  if (!q || q.length > 1000) throw new HttpError(400, 'Enter something to search for.');
  const query = { q, matchCase: !!body.matchCase, wholeWord: !!body.wholeWord, regex: !!body.regex };
  if (query.regex) {
    try { new RegExp(q, 'u'); } catch (err) { throw new HttpError(400, `Invalid regular expression: ${err.message.replace(/^Invalid regular expression: /, '')}`); }
  }
  return query;
}

function projectTexts(projectId, onlyPaths) {
  return listTree(projectId)
    .filter((f) => f.type === 'file' && f.text && f.size <= MAX_FILE && (!onlyPaths || onlyPaths.includes(f.path)))
    .sort((a, b) => a.path.localeCompare(b.path))
    .map((f) => ({ path: f.path, text: readText(projectId, f.path) }));
}

function inWorker(data) {
  return new Promise((resolve, reject) => {
    const worker = new Worker(new URL('./search-worker.js', import.meta.url), { workerData: data });
    const timer = setTimeout(() => { worker.terminate(); reject(new HttpError(400, 'The search took too long. Simplify the regular expression.')); }, TIMEOUT_MS);
    worker.once('message', (msg) => { clearTimeout(timer); worker.terminate(); msg.ok ? resolve(msg.result) : reject(new HttpError(400, msg.error)); });
    worker.once('error', (err) => { clearTimeout(timer); reject(new HttpError(400, err.message)); });
  });
}

export async function searchProject(projectId, body) {
  const query = cleanQuery(body);
  const result = await inWorker({ files: projectTexts(projectId), query });
  return { ...result, total: result.files.reduce((a, f) => a + f.count, 0) };
}

/**
 * Replace every match (optionally only in `paths`), or one `occurrence` {path, offset, length}.
 * A version is saved first when replacing more than one match, so it can be undone from History.
 */
export async function replaceInProject(projectId, userId, body) {
  const query = cleanQuery(body);
  const replacement = String(body.replacement ?? '');
  const literal = query.regex ? replacement : replacement.replace(/\$/g, '$$$$');
  const occurrence = body.occurrence && typeof body.occurrence.path === 'string'
    ? { path: body.occurrence.path, offset: Number(body.occurrence.offset), length: Number(body.occurrence.length) } : null;
  const paths = occurrence ? [occurrence.path] : Array.isArray(body.paths) ? body.paths.map(String) : null;
  const result = await inWorker({ files: projectTexts(projectId, paths), query, replacement: literal, occurrence });
  const changed = Object.entries(result.replaced);
  const count = changed.reduce((a, [, r]) => a + r.count, 0);
  if (count > 1) takeSnapshot(projectId, { kind: 'manual', label: `Before replacing “${query.q.slice(0, 40)}”`, userId });
  for (const [path, r] of changed) setText(projectId, path, r.text);
  return { count, files: changed.map(([path, r]) => ({ path, count: r.count })) };
}
