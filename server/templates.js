// Project templates: a folder per template under server/templates/, each with a template.json
// describing it. Templates are stored as a single main.tex; "one file per section" is produced
// at creation time by splitting it.
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { config } from './config.js';

export const TEMPLATES_DIR = path.join(path.dirname(fileURLToPath(import.meta.url)), 'templates');

export const CATEGORIES = [
  ['general', 'General'],
  ['economics', 'Economics'],
  ['social', 'Political science & psychology'],
  ['physics', 'Physics & astronomy'],
  ['computing', 'Computer science & engineering'],
  ['multidisciplinary', 'Multidisciplinary & publishers'],
];

let cache = null;
const available = new Map();

/** Is every class/package the template needs installed? (Checked once per file with kpsewhich.) */
function hasFile(name) {
  if (config.compileSandbox === 'docker') return true; // the RooTeX image ships the publisher classes
  if (!available.has(name)) {
    const r = spawnSync('kpsewhich', [name], { encoding: 'utf8' });
    available.set(name, r.status === 0 && r.stdout.trim().length > 0);
  }
  return available.get(name);
}

export function loadTemplates() {
  if (cache) return cache;
  cache = [];
  for (const id of fs.readdirSync(TEMPLATES_DIR)) {
    const metaPath = path.join(TEMPLATES_DIR, id, 'template.json');
    if (!fs.existsSync(metaPath)) continue;
    const meta = JSON.parse(fs.readFileSync(metaPath, 'utf8'));
    cache.push({ id, order: 100, requires: [], splittable: true, mainFile: 'main.tex', engine: 'pdflatex', ...meta });
  }
  cache.sort((a, b) => a.order - b.order || a.name.localeCompare(b.name));
  return cache;
}

export function getTemplate(id) {
  return loadTemplates().find((t) => t.id === id) || null;
}

export function listTemplates() {
  return loadTemplates().map((t) => ({
    id: t.id, name: t.name, category: t.category, description: t.description, guidelines: t.guidelines || null,
    official: !!t.official, splittable: t.splittable, engine: t.engine,
    missing: t.requires.filter((r) => !hasFile(r)),
  }));
}

// ------------------------------------------------------------------ splitting into files

const STOP = /^\s*\\(?:end\{document\}|appendix\b|bibliography\{|bibliographystyle|printbibliography|begin\{thebibliography\}|section\*\{(?:Acknowledg|References|Bibliography))/i;

/** The text inside the balanced braces starting at `open`. */
function braceArg(line, open) {
  if (open < 0) return '';
  let depth = 0;
  for (let k = open; k < line.length; k++) {
    if (line[k] === '\\') { k++; continue; }
    if (line[k] === '{') depth++;
    else if (line[k] === '}' && --depth === 0) return line.slice(open + 1, k);
  }
  return line.slice(open + 1);
}

function slugify(title, used) {
  const base = title.replace(/\\[a-zA-Z@]+\*?/g, ' ').replace(/[{}$~]/g, ' ')
    .toLowerCase().normalize('NFKD').replace(/[̀-ͯ]/g, '')
    .replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40) || 'section';
  let slug = base;
  for (let n = 2; used.has(slug); n++) slug = `${base}-${n}`;
  used.add(slug);
  return slug;
}

/**
 * Move each \chapter (or, without chapters, each \section) of the document body into its own
 * file under `folder/`, replacing it with \input{…}. Returns { main, files } or null.
 */
export function splitSections(text, folder = 'sections') {
  const lines = text.split('\n');
  const start = lines.findIndex((l) => /^\s*\\begin\{document\}/.test(l));
  if (start < 0) return null;
  const isHead = (cmd) => (l) => new RegExp(`^\\s*\\\\${cmd}\\*?(?:\\[[^\\]]*\\])?\\{`).test(l);
  const body = lines.slice(start + 1);
  const level = body.some(isHead('chapter')) ? 'chapter' : 'section';
  const atLevel = isHead(level);
  const higher = level === 'section' ? (l) => isHead('chapter')(l) || isHead('part')(l) : isHead('part');

  const parts = [];
  for (let i = start + 1; i < lines.length; i++) {
    if (STOP.test(lines[i])) break; // back matter (bibliography, appendix…) stays in the main file
    if (!atLevel(lines[i])) continue;
    let end = i + 1;
    while (end < lines.length && !atLevel(lines[end]) && !higher(lines[end]) && !STOP.test(lines[end])) end++;
    let last = end - 1;
    while (last > i && !lines[last].trim()) last--;
    const title = braceArg(lines[i], lines[i].indexOf('{')) || level;
    parts.push({ from: i, to: last, title });
    i = end - 1;
  }
  if (!parts.length) return null;

  const used = new Set();
  const files = {};
  const out = [];
  let cursor = 0;
  for (const p of parts) {
    out.push(...lines.slice(cursor, p.from));
    const slug = slugify(p.title, used);
    files[`${folder}/${slug}.tex`] = `${lines.slice(p.from, p.to + 1).join('\n')}\n`;
    out.push(`\\input{${folder}/${slug}}`);
    cursor = p.to + 1;
  }
  out.push(...lines.slice(cursor));
  return { main: out.join('\n'), files, folder };
}

/** Copy a template into `dest`, optionally one file per section. */
export function materialize(template, dest, { layout = 'single' } = {}) {
  const src = path.join(TEMPLATES_DIR, template.id);
  fs.cpSync(src, dest, { recursive: true, filter: (f) => path.basename(f) !== 'template.json' });
  if (layout === 'split' && template.splittable) {
    const mainPath = path.join(dest, template.mainFile);
    const result = splitSections(fs.readFileSync(mainPath, 'utf8'), template.splitFolder || 'sections');
    if (result) {
      for (const [rel, content] of Object.entries(result.files)) {
        fs.mkdirSync(path.dirname(path.join(dest, rel)), { recursive: true });
        fs.writeFileSync(path.join(dest, rel), content);
      }
      fs.writeFileSync(mainPath, result.main);
    }
  }
}
