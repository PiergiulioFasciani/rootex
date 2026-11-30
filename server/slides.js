// The slides studio's server side: which PDF pages belong to which frame, quick previews of
// a single frame (optionally in another theme), and sample pictures of the Beamer themes.
import fs from 'node:fs';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { config } from './config.js';
import { buildDir, projectDir } from './storage.js';
import { readText, flushProject } from './collab.js';
import { runTool, syncSources, parseLog, TEX_PROGRAMS } from './compile.js';
import { HttpError } from './util.js';
import { parseDeck, singleFrameDocument, THEMES, COLOR_THEMES, setDesign, frameKey } from '../shared/beamer.js';

function synctexPages(dir, file, line) {
  return new Promise((resolve) => {
    execFile('synctex', ['view', '-i', `${line}:0:${file}`, '-o', 'output.pdf'], { cwd: dir, timeout: 5000 }, (_err, stdout) => {
      resolve([...new Set([...String(stdout || '').matchAll(/^Page:(\d+)$/gm)].map((m) => Number(m[1])))].sort((a, b) => a - b));
    });
  });
}

/** Page ranges of every typeset frame, from Beamer's .nav file. */
function navFrames(dir) {
  let nav = '';
  try { nav = fs.readFileSync(path.join(dir, 'output.nav'), 'latin1'); } catch { return null; }
  return [...nav.matchAll(/\\beamer@framepages\s*\{(\d+)\}\{(\d+)\}/g)].map((m) => [Number(m[1]), Number(m[2])]);
}

/**
 * Frames of the main file as last compiled, each with its PDF pages ([first, last]).
 * Beamer may add frames of its own (e.g. an outline at each section), so frames are matched
 * to pages with SyncTeX, falling back to their order.
 */
export async function slideMap(project) {
  const dir = buildDir(project.id);
  let source;
  try { source = fs.readFileSync(path.join(dir, project.main_file), 'utf8'); } catch { throw new HttpError(409, 'Compile the presentation first.'); }
  const deck = parseDeck(source);
  if (!deck.isBeamer) return { beamer: false, frames: [] };
  const ranges = navFrames(dir) || [];
  const pages = [];
  const queue = deck.frames.map((f, i) => [i, f]);
  const hasSync = fs.existsSync(path.join(dir, 'output.synctex.gz'));
  await Promise.all(Array.from({ length: 4 }, async () => {
    while (queue.length) {
      const [i, f] = queue.shift();
      pages[i] = hasSync ? await synctexPages(dir, project.main_file, f.endLine) : [];
    }
  }));
  const used = new Set();
  let frames = deck.frames.map((f, i) => {
    const p = pages[i][pages[i].length - 1];
    const r = p ? ranges.findIndex((x, k) => !used.has(k) && x[0] <= p && p <= x[1]) : -1;
    if (r >= 0) used.add(r);
    return { index: i, key: frameKey(source, f), title: f.titleText, notes: f.notes, pages: r >= 0 ? ranges[r] : null };
  });
  if (frames.some((f) => !f.pages) && ranges.length === deck.frames.length) {
    frames = frames.map((f, i) => ({ ...f, pages: ranges[i] }));
  }
  return { beamer: true, frames, pageCount: ranges.length ? ranges[ranges.length - 1][1] : 0 };
}

const previewLocks = new Map();

/** Compile one frame of the live main file (one TeX run). Returns { pdf: Buffer | null, errors }. */
export async function previewFrame(project, { index, design = {} }) {
  // One preview per project at a time; a newer request replaces a waiting one.
  const prev = previewLocks.get(project.id) || Promise.resolve();
  const run = prev.catch(() => {}).then(() => doPreview(project, { index, design }));
  previewLocks.set(project.id, run);
  run.finally(() => { if (previewLocks.get(project.id) === run) previewLocks.delete(project.id); }).catch(() => {});
  return run;
}

async function doPreview(project, { index, design }) {
  const text = readText(project.id, project.main_file);
  if (text === null || text === undefined) throw new HttpError(404, 'The main file is missing.');
  const deck = parseDeck(text);
  if (!deck.isBeamer) throw new HttpError(400, 'The main document is not a Beamer presentation.');
  const doc = singleFrameDocument(text, deck, Number(index), { design: cleanDesign(design) });
  if (!doc) throw new HttpError(404, 'There is no such slide.');
  flushProject(project.id);
  const dir = path.join(projectDir(project.id), 'preview');
  syncSources(project.id, dir);
  const name = 'rootex-slide-preview';
  fs.writeFileSync(path.join(dir, `${name}.tex`), doc);
  for (const ext of ['pdf', 'log']) fs.rmSync(path.join(dir, `${name}.${ext}`), { force: true });
  const engine = TEX_PROGRAMS[project.engine] || 'pdflatex';
  const result = await runTool({
    cwd: dir, hostCwd: config.hostDataDir && path.join(config.hostDataDir, 'projects', project.id, 'preview'), name: `${project.id}-slide`, timeoutMs: 30_000,
  }, engine, ['-interaction=nonstopmode', '-file-line-error', '-no-shell-escape', `-jobname=${name}`, `${name}.tex`]);
  const log = fs.existsSync(path.join(dir, `${name}.log`)) ? fs.readFileSync(path.join(dir, `${name}.log`), 'latin1') : result.output;
  const pdfPath = path.join(dir, `${name}.pdf`);
  const pdf = fs.existsSync(pdfPath) ? fs.readFileSync(pdfPath) : null;
  const errors = parseLog(log).filter((e) => e.level === 'error').slice(0, 5).map((e) => ({ message: e.message, line: e.line }));
  if (result.timedOut) errors.unshift({ message: 'The preview took too long.' });
  return { pdf, errors };
}

const NAME = /^[A-Za-z][A-Za-z0-9-]{0,40}$/;
function cleanDesign(design) {
  const out = {};
  for (const k of ['theme', 'color', 'font', 'inner', 'outer']) {
    if (design[k] === undefined) continue;
    if (design[k] !== null && !NAME.test(design[k])) throw new HttpError(400, 'Unknown theme.');
    out[k] = design[k];
  }
  if (design.aspect !== undefined) {
    if (!/^\d{2,4}$/.test(String(design.aspect))) throw new HttpError(400, 'Unknown aspect ratio.');
    out.aspect = String(design.aspect);
  }
  return out;
}

// ------------------------------------------------------------------ theme samples

const kpse = new Map();
function hasFile(name) {
  if (!kpse.has(name)) {
    kpse.set(name, new Promise((resolve) => execFile('kpsewhich', [name], { timeout: 5000 }, (err, out) => resolve(!err && !!String(out).trim()))));
  }
  return kpse.get(name);
}

export async function themeList() {
  const themes = await Promise.all(THEMES.map(async (t) => ({ name: t, available: t === 'default' || await hasFile(`beamertheme${t}.sty`) })));
  const colors = await Promise.all(COLOR_THEMES.map(async (c) => ({ name: c, available: c === 'default' || await hasFile(`beamercolortheme${c}.sty`) })));
  return { themes, colors };
}

const SAMPLE = `\\documentclass[aspectratio=169]{beamer}
\\usepackage[T1]{fontenc}
\\title{Presentation title}
\\author{Author}
\\begin{document}
\\section{Section}
\\begin{frame}{Slide title}
  \\begin{itemize}
    \\item A first point
    \\item A second point
  \\end{itemize}
  \\begin{block}{A block}
    Text in a block.
  \\end{block}
\\end{frame}
\\end{document}
`;

const sampleLocks = new Map();
const sampleQueues = [Promise.resolve(), Promise.resolve()]; // two at a time
let nextQueue = 0;

/** A one-page PDF of a sample slide in the given theme and colour theme (cached). */
export function themeSample(theme, color) {
  if (!THEMES.includes(theme) || !COLOR_THEMES.includes(color)) throw new HttpError(400, 'Unknown theme.');
  const dir = path.join(config.dataDir, 'cache', 'beamer-themes');
  const file = path.join(dir, `${theme}--${color}.pdf`);
  if (fs.existsSync(file)) return Promise.resolve(file);
  const key = `${theme}--${color}`;
  if (sampleLocks.has(key)) return sampleLocks.get(key);
  // one at a time: they are small, and a gallery asks for many at once
  const q = nextQueue++ % sampleQueues.length;
  const run = sampleQueues[q].catch(() => {}).then(async () => {
    fs.mkdirSync(dir, { recursive: true });
    let src = SAMPLE;
    for (const [k, v] of [['theme', theme], ['color', color]]) {
      for (const c of setDesign(src, k, v).sort((a, b) => b.from - a.from)) src = src.slice(0, c.from) + c.insert + src.slice(c.to);
    }
    const job = `s-${key}`;
    fs.writeFileSync(path.join(dir, `${job}.tex`), src);
    await runTool({ cwd: dir, hostCwd: config.hostDataDir && path.join(config.hostDataDir, 'cache', 'beamer-themes'), name: 'theme-sample', timeoutMs: 30_000 },
      'pdflatex', ['-interaction=nonstopmode', '-no-shell-escape', `-jobname=${job}`, `${job}.tex`]);
    const out = path.join(dir, `${job}.pdf`);
    for (const ext of ['aux', 'log', 'nav', 'out', 'snm', 'toc', 'tex']) fs.rmSync(path.join(dir, `${job}.${ext}`), { force: true });
    if (!fs.existsSync(out)) throw new HttpError(500, 'This theme could not be shown.');
    fs.renameSync(out, file);
    return file;
  });
  sampleQueues[q] = run;
  sampleLocks.set(key, run);
  run.finally(() => sampleLocks.delete(key)).catch(() => {});
  return run;
}

