// SyncTeX: map a source line to a spot in the PDF, and a click in the PDF back to the source.
// Uses the `synctex` command that ships with TeX Live, against the last compile's output.
import fs from 'node:fs';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { buildDir } from './storage.js';
import { HttpError } from './util.js';

function run(args, cwd) {
  return new Promise((resolve, reject) => {
    execFile('synctex', args, { cwd, timeout: 5000, maxBuffer: 1024 * 1024 }, (err, stdout) => {
      if (err && !stdout) reject(new HttpError(500, 'SyncTeX is not available on this server.'));
      else resolve(stdout);
    });
  });
}

function requireOutput(projectId) {
  const dir = buildDir(projectId);
  if (!fs.existsSync(path.join(dir, 'output.synctex.gz')) || !fs.existsSync(path.join(dir, 'output.pdf'))) {
    throw new HttpError(409, 'Compile the project first.');
  }
  return dir;
}

/** Source position -> boxes in the PDF ({page, h, v, W, H} in PDF points from the top-left). */
export async function forwardSearch(projectId, file, line, column = 0) {
  const dir = requireOutput(projectId);
  const out = await run(['view', '-i', `${line}:${column}:${file}`, '-o', 'output.pdf'], dir);
  const boxes = [];
  let cur = null;
  for (const l of out.split('\n')) {
    const [k, ...rest] = l.split(':');
    const v = rest.join(':');
    if (k === 'Page') { cur = { page: Number(v) }; boxes.push(cur); }
    else if (cur && ['h', 'v', 'W', 'H'].includes(k)) cur[k] = Number(v);
  }
  return boxes.filter((b) => b.page > 0 && Number.isFinite(b.v));
}

/** PDF position (page, x, y in points from the top-left) -> {file, line}. */
export async function reverseSearch(projectId, page, x, y) {
  const dir = requireOutput(projectId);
  const out = await run(['edit', '-o', `${page}:${x}:${y}:output.pdf`], dir);
  const input = out.match(/^Input:(.*)$/m)?.[1];
  const line = Number(out.match(/^Line:(-?\d+)$/m)?.[1]);
  if (!input || !(line > 0)) return null;
  // Paths are recorded as the compiler saw them: /…/build/./file.tex locally, /compile/./file.tex in Docker.
  let rel = input.trim();
  for (const prefix of [dir + path.sep, '/compile/']) if (rel.startsWith(prefix)) rel = rel.slice(prefix.length);
  rel = rel.replace(/^(\.\/)+/, '').replace(/\/\.\//g, '/');
  if (rel.startsWith('/') || rel.includes('..')) return null; // a file outside the project (e.g. a package)
  return { file: rel, line };
}
