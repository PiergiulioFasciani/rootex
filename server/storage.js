// On-disk layout of a project:
//   data/projects/<id>/files/...   the real source tree (what gets compiled and zipped)
//   data/projects/<id>/ydocs/...   CRDT state for text files, mirroring the files tree
//   data/projects/<id>/build/      latexmk working directory (aux files kept between runs)
//   data/projects/<id>/output/     last successful output.pdf, output.log, output.synctex.gz
import fs from 'node:fs';
import path from 'node:path';
import { config } from './config.js';
import { HttpError } from './util.js';

const TEXT_EXTENSIONS = new Set([
  'tex', 'bib', 'cls', 'sty', 'bst', 'bbx', 'cbx', 'lbx', 'dbx', 'def', 'cfg', 'clo', 'ltx', 'dtx', 'ins',
  'txt', 'md', 'markdown', 'csv', 'tsv', 'dat', 'json', 'yaml', 'yml', 'xml', 'lua', 'py', 'r', 'm',
  'tikz', 'pgf', 'asy', 'gp', 'gnuplot', 'latexmkrc', 'bibtex', 'rnw', 'typ', 'svg', 'gitignore',
]);

export function isTextPath(p) {
  const base = path.posix.basename(p).toLowerCase();
  if (base === 'latexmkrc' || base === '.latexmkrc') return true;
  const ext = base.includes('.') ? base.split('.').pop() : '';
  return TEXT_EXTENSIONS.has(ext);
}

export const projectDir = (id) => path.join(config.dataDir, 'projects', id);
export const filesDir = (id) => path.join(projectDir(id), 'files');
export const ydocDir = (id) => path.join(projectDir(id), 'ydocs');
export const buildDir = (id) => path.join(projectDir(id), 'build');
export const outputDir = (id) => path.join(projectDir(id), 'output');

/**
 * Validate and normalise a project-relative path ("chapters/intro.tex").
 * Rejects absolute paths, "..", hidden segments that matter to us, and odd characters.
 */
export function cleanPath(p) {
  if (typeof p !== 'string') throw new HttpError(400, 'Missing path.');
  const parts = p.replace(/\\/g, '/').split('/').filter((s) => s && s !== '.');
  if (!parts.length) throw new HttpError(400, 'Empty path.');
  for (const s of parts) {
    if (s === '..' || s.length > 200 || /[\x00-\x1f<>:"|?*]/.test(s)) {
      throw new HttpError(400, `Invalid path segment: ${s}`);
    }
  }
  if (parts.length > 20) throw new HttpError(400, 'Path is nested too deeply.');
  return parts.join('/');
}

export function absFile(projectId, rel) {
  const root = filesDir(projectId);
  const abs = path.join(root, cleanPath(rel));
  if (!abs.startsWith(root + path.sep)) throw new HttpError(400, 'Invalid path.');
  return abs;
}

export function absYdoc(projectId, rel) {
  return path.join(ydocDir(projectId), cleanPath(rel) + '.ystate');
}

export function initProjectDirs(id) {
  for (const d of [filesDir(id), ydocDir(id), buildDir(id), outputDir(id)]) fs.mkdirSync(d, { recursive: true });
}

/** Flat listing of every file and folder in the project. */
export function listTree(projectId) {
  const root = filesDir(projectId);
  const out = [];
  const walk = (dir, prefix) => {
    let entries = [];
    try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
    for (const e of entries) {
      if (e.isSymbolicLink()) continue;
      const rel = prefix ? `${prefix}/${e.name}` : e.name;
      if (e.isDirectory()) {
        out.push({ path: rel, type: 'dir' });
        walk(path.join(dir, e.name), rel);
      } else if (e.isFile()) {
        const st = fs.statSync(path.join(dir, e.name));
        out.push({ path: rel, type: 'file', size: st.size, text: isTextPath(rel), mtime: st.mtimeMs });
      }
    }
  };
  walk(root, '');
  out.sort((a, b) => a.path.localeCompare(b.path));
  return out;
}

export function exists(projectId, rel) {
  return fs.existsSync(absFile(projectId, rel));
}

export function writeFileAtomic(abs, data) {
  fs.mkdirSync(path.dirname(abs), { recursive: true });
  const tmp = `${abs}.tmp-${process.pid}-${Math.random().toString(36).slice(2)}`;
  fs.writeFileSync(tmp, data);
  fs.renameSync(tmp, abs);
}

export function removeEmptyParents(projectId, abs) {
  const root = filesDir(projectId);
  let dir = path.dirname(abs);
  while (dir.startsWith(root + path.sep)) {
    try { fs.rmdirSync(dir); } catch { break; }
    dir = path.dirname(dir);
  }
}

export function dirSize(dir) {
  let total = 0;
  const walk = (d) => {
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      const p = path.join(d, e.name);
      if (e.isDirectory()) walk(p);
      else if (e.isFile()) total += fs.statSync(p).size;
    }
  };
  try { walk(dir); } catch { /* ignore */ }
  return total;
}
