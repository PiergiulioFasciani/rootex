// Bundles the browser client into ./public with esbuild.
import { build } from 'esbuild';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const out = path.join(root, 'public');
fs.rmSync(out, { recursive: true, force: true });
fs.mkdirSync(out, { recursive: true });

await build({
  entryPoints: [path.join(root, 'client/src/main.js')],
  bundle: true,
  format: 'esm',
  target: 'es2022',
  minify: process.env.NODE_ENV !== 'development',
  sourcemap: true,
  outfile: path.join(out, 'app.js'),
  logLevel: 'info',
});

// Spell-checking worker (Hunspell compiled to WebAssembly).
await build({
  entryPoints: [path.join(root, 'client/src/editor/spell-worker.js')],
  bundle: true,
  format: 'esm',
  platform: 'browser',
  // hunspell-asm's ES-module build calls an import namespace as a function; its CommonJS build is fine.
  mainFields: ['browser', 'main'],
  alias: { nanoid: path.join(root, 'scripts/shims/nanoid.cjs') },
  target: 'es2022',
  minify: process.env.NODE_ENV !== 'development',
  outfile: path.join(out, 'spell-worker.js'),
  logLevel: 'warning',
});

// Hunspell dictionaries (each keeps its own licence file alongside).
const DICTS = { 'en-US': 'dictionary-en', 'en-GB': 'dictionary-en-gb', it: 'dictionary-it', fr: 'dictionary-fr', de: 'dictionary-de', es: 'dictionary-es' };
fs.mkdirSync(path.join(out, 'dicts'), { recursive: true });
for (const [lang, pkg] of Object.entries(DICTS)) {
  const dir = path.join(root, 'node_modules', pkg);
  fs.copyFileSync(path.join(dir, 'index.aff'), path.join(out, 'dicts', `${lang}.aff`));
  fs.copyFileSync(path.join(dir, 'index.dic'), path.join(out, 'dicts', `${lang}.dic`));
  const lic = fs.readdirSync(dir).find((f) => /^licen[cs]e/i.test(f));
  if (lic) fs.copyFileSync(path.join(dir, lic), path.join(out, 'dicts', `${lang}.LICENSE.txt`));
}

fs.copyFileSync(path.join(root, 'client/index.html'), path.join(out, 'index.html'));
fs.copyFileSync(path.join(root, 'client/styles.css'), path.join(out, 'styles.css'));
fs.copyFileSync(path.join(root, 'client/favicon.svg'), path.join(out, 'favicon.svg'));
fs.cpSync(path.join(root, 'client/brand'), path.join(out, 'brand'), { recursive: true });
fs.copyFileSync(
  path.join(root, 'node_modules/pdfjs-dist/build/pdf.worker.min.mjs'),
  path.join(out, 'pdf.worker.min.mjs'),
);
console.log('Client built into public/');
