// Is a TeX file (class, package, font metric…) installed? Checked with kpsewhich, once per name.
import { spawnSync } from 'node:child_process';

const cache = new Map();
let haveKpsewhich = null;

export function hasTeXFile(name) {
  if (haveKpsewhich === null) haveKpsewhich = spawnSync('kpsewhich', ['--version']).status === 0;
  if (!haveKpsewhich) return true; // no local TeX to ask (e.g. compiles run elsewhere): assume yes
  if (!cache.has(name)) {
    const r = spawnSync('kpsewhich', [name], { encoding: 'utf8' });
    cache.set(name, r.status === 0 && r.stdout.trim().length > 0);
  }
  return cache.get(name);
}

export const missingTeXFiles = (names = []) => names.filter((n) => !hasTeXFile(n));
