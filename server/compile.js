// LaTeX compilation with latexmk, either directly on this machine or inside a throwaway
// Docker container, plus a log parser that turns TeX's log into clickable errors.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawn } from 'node:child_process';
import { config } from './config.js';
import { refineIssues } from './logexplain.js';
import { filesDir, buildDir, outputDir, writeFileAtomic } from './storage.js';
import { flushProject } from './collab.js';
import { installMissing } from './tex-install.js';
import { broadcast } from './events.js';

export const ENGINES = { pdflatex: '-pdf', xelatex: '-xelatex', lualatex: '-lualatex' };

const locks = new Map(); // projectId -> Promise (serialises compiles per project)
const cacheDir = path.join(config.dataDir, 'cache', 'texmf-var');
fs.mkdirSync(cacheDir, { recursive: true });

/** Mirror the source tree into the build dir, keeping aux files but removing deleted sources. */
export function syncSources(projectId, dst = buildDir(projectId)) {
  const src = filesDir(projectId);
  fs.mkdirSync(dst, { recursive: true });
  const manifestPath = path.join(dst, '.rootex-sources.json');
  let previous = [];
  try { previous = JSON.parse(fs.readFileSync(manifestPath, 'utf8')); } catch { /* first run */ }

  const current = [];
  const walk = (dir, rel) => {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      const r = rel ? `${rel}/${e.name}` : e.name;
      if (e.isDirectory()) walk(path.join(dir, e.name), r);
      else if (e.isFile()) current.push(r);
    }
  };
  walk(src, '');

  const keep = new Set(current);
  for (const r of previous) if (!keep.has(r)) fs.rmSync(path.join(dst, r), { force: true });
  for (const r of current) {
    const from = path.join(src, r);
    const to = path.join(dst, r);
    const a = fs.statSync(from);
    let b = null;
    try { b = fs.statSync(to); } catch { /* missing */ }
    if (!b || b.size !== a.size || b.mtimeMs < a.mtimeMs) {
      fs.mkdirSync(path.dirname(to), { recursive: true });
      fs.copyFileSync(from, to);
    }
  }
  fs.writeFileSync(manifestPath, JSON.stringify(current));
}

function latexmkArgs(engine, mainFile) {
  return [
    ENGINES[engine] || '-pdf',
    '-g', // always run at least once, so the log (and the error list) is always fresh
    '-f', // keep going past errors so BibTeX/Biber still run and partial PDFs appear
    '-interaction=nonstopmode',
    '-file-line-error',
    '-synctex=1',
    '-no-shell-escape',
    '-jobname=output',
    mainFile,
  ];
}

const texEnv = {
  openin_any: 'p', // TeX may only read files inside the project (plus the TeX distribution)
  openout_any: 'p', // ...and only write inside the build directory
  shell_escape: 'f',
  max_print_line: '10000', // stop TeX wrapping log lines, which makes parsing reliable
  error_line: '254',
  half_error_line: '238',
};

function runProcess(cmd, args, opts, timeoutMs, onTimeout) {
  return new Promise((resolve) => {
    const child = spawn(cmd, args, { ...opts, detached: true, stdio: ['ignore', 'pipe', 'pipe'] });
    let output = '';
    const collect = (d) => { if (output.length < 200_000) output += d.toString(); };
    child.stdout.on('data', collect);
    child.stderr.on('data', collect);
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      onTimeout?.();
      try { process.kill(-child.pid, 'SIGKILL'); } catch { /* already gone */ }
    }, timeoutMs);
    child.on('error', (err) => { clearTimeout(timer); resolve({ code: -1, output: String(err), timedOut }); });
    child.on('close', (code) => { clearTimeout(timer); resolve({ code, output, timedOut }); });
  });
}

function runLatexmk(projectId, engine, mainFile) {
  return runTool({ cwd: buildDir(projectId), hostCwd: config.hostDataDir && path.join(config.hostDataDir, 'projects', projectId, 'build'), name: projectId }, 'latexmk', latexmkArgs(engine, mainFile));
}

export const TEX_PROGRAMS = { pdflatex: 'pdflatex', xelatex: 'xelatex', lualatex: 'lualatex' };

/**
 * Run a TeX program in `cwd`, directly or in a throwaway container (with `hostCwd`, the same
 * folder as the Docker host sees it, when RooTeX itself runs in Docker).
 */
export function runTool({ cwd, hostCwd, name: label, timeoutMs = config.compileTimeoutSec * 1000 }, cmd, args) {
  if (config.sandbox === 'docker') {
    const hostBuild = hostCwd || cwd;
    const hostCache = config.hostDataDir ? path.join(config.hostDataDir, 'cache', 'texmf-var') : cacheDir;
    const name = `rootex-compile-${String(label).replace(/[^\w-]/g, '')}-${crypto.randomBytes(4).toString('hex')}`;
    const uid = process.getuid?.() ?? 1000;
    const gid = process.getgid?.() ?? 1000;
    const dockerArgs = [
      'run', '--rm', '--name', name,
      '--network', 'none',
      '--memory', config.compileMemory, '--cpus', config.compileCpus, '--pids-limit', '512',
      '--cap-drop', 'ALL', '--security-opt', 'no-new-privileges',
      '--user', `${uid}:${gid}`,
      '-v', `${hostBuild}:/compile`, '-v', `${hostCache}:/texmf-var`,
      '-w', '/compile',
      '-e', 'HOME=/compile', '-e', 'TEXMFVAR=/texmf-var',
      ...Object.entries(texEnv).flatMap(([k, v]) => ['-e', `${k}=${v}`]),
      '--entrypoint', cmd,
      config.compileImage,
      ...args,
    ];
    return runProcess('docker', dockerArgs, { cwd }, timeoutMs, () => {
      spawn('docker', ['kill', name], { stdio: 'ignore' }).on('error', () => {});
    });
  }

  return runProcess(cmd, args, {
    cwd,
    env: { ...process.env, ...texEnv, HOME: cwd, TEXMFVAR: cacheDir },
  }, timeoutMs);
}

/**
 * Compile a project. Calls for the same project are queued, so two people pressing
 * "Recompile" at once just get two consecutive builds.
 */
export function compileProject(project, { clean = false } = {}) {
  const prev = locks.get(project.id) || Promise.resolve();
  const run = prev.catch(() => {}).then(() => doCompile(project, { clean }));
  locks.set(project.id, run);
  run.finally(() => { if (locks.get(project.id) === run) locks.delete(project.id); });
  return run;
}

async function doCompile(project, { clean }) {
  const started = Date.now();
  flushProject(project.id);
  const bdir = buildDir(project.id);
  if (clean) fs.rmSync(bdir, { recursive: true, force: true });
  syncSources(project.id);

  const mainAbs = path.join(filesDir(project.id), project.main_file);
  if (!fs.existsSync(mainAbs)) {
    return {
      status: 'failure', pdf: false, durationMs: 0,
      errors: [{ level: 'error', file: null, line: null, message: `Main document "${project.main_file}" does not exist. Choose another one in the compile menu.` }],
    };
  }

  for (const ext of ['pdf', 'log', 'synctex.gz']) fs.rmSync(path.join(bdir, `output.${ext}`), { force: true });
  let result = await runLatexmk(project.id, project.engine, project.main_file);
  // Desktop app: install missing LaTeX packages and try again (a few rounds, as one package
  // often reveals the next).
  const installNotes = [];
  for (let round = 0; round < 4 && config.texAutoInstall && !result.timedOut; round++) {
    const logNow = (fs.existsSync(path.join(bdir, 'output.log')) ? fs.readFileSync(path.join(bdir, 'output.log'), 'latin1') : '') + result.output;
    const inst = await installMissing(logNow, (packages) => broadcast(project.id, { type: 'tex-installing', packages }));
    if (!inst.tried) break;
    if (!inst.installed) { installNotes.push(inst.message); break; }
    broadcast(project.id, { type: 'tex-installed', packages: inst.packages });
    installNotes.push(`Installed the LaTeX package${inst.packages.length === 1 ? '' : 's'} ${inst.packages.join(', ')}.`);
    result = await runLatexmk(project.id, project.engine, project.main_file);
  }

  const odir = outputDir(project.id);
  fs.mkdirSync(odir, { recursive: true });
  const logPath = path.join(bdir, 'output.log');
  const log = fs.existsSync(logPath) ? fs.readFileSync(logPath, 'latin1') : '';
  writeFileAtomic(path.join(odir, 'output.log'), log || result.output);
  const pdfPath = path.join(bdir, 'output.pdf');
  const hasPdf = fs.existsSync(pdfPath) && fs.statSync(pdfPath).size > 0;
  if (hasPdf) {
    writeFileAtomic(path.join(odir, 'output.pdf'), fs.readFileSync(pdfPath));
    const syncPath = path.join(bdir, 'output.synctex.gz');
    if (fs.existsSync(syncPath)) writeFileAtomic(path.join(odir, 'output.synctex.gz'), fs.readFileSync(syncPath));
  }

  const errors = refineIssues(parseLog(log));
  if (result.timedOut) {
    errors.unshift({ level: 'error', file: null, line: null, message: `Compilation timed out after ${config.compileTimeoutSec} seconds.` });
  } else if (!log && result.code !== 0) {
    errors.unshift({ level: 'error', file: null, line: null, message: `latexmk could not run: ${result.output.slice(0, 500)}` });
  }
  for (const note of installNotes.reverse()) errors.unshift({ level: /^Installed/.test(note) ? 'minor' : 'error', file: null, line: null, message: note });
  const errorCount = errors.filter((e) => e.level === 'error').length;
  return {
    status: result.timedOut ? 'timeout' : !hasPdf ? 'failure' : errorCount ? 'error' : 'success',
    pdf: hasPdf,
    durationMs: Date.now() - started,
    errors,
  };
}

/**
 * Parse a TeX log into errors, warnings and bad boxes. Tracks which file is being read by
 * following the "(./file.tex ... )" nesting TeX prints, so warnings point at the right file.
 */
export function parseLog(log) {
  const items = [];
  const lines = log.split(/\r?\n/);
  const stack = [];
  const currentFile = () => {
    for (let i = stack.length - 1; i >= 0; i--) if (stack[i]) return stack[i];
    return null;
  };
  const projectFile = (f) => {
    if (!f) return null;
    if (f.startsWith('./')) return f.slice(2);
    if (f.startsWith('/') || /^[A-Za-z]:/.test(f)) return null; // system file (package, class)
    return f;
  };
  const fileRe = /^\(([^\s()"]+?\.(?:tex|ltx|sty|cls|bbl|aux|toc|lof|lot|out|clo|def|cfg|fd|bib|ind|nav|snm|vrb|tikz|pgf|dtx|txt))/;

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];

    // file:line: message  (from -file-line-error)
    const fle = line.match(/^(\.?\/?[^:\s][^:]*?\.[A-Za-z]+):(\d+): (.*)$/);
    if (fle) {
      let message = fle[3];
      // Pull in TeX's context lines ("l.12 \foo") for a more useful message.
      const context = [];
      for (let j = i + 1; j < Math.min(i + 8, lines.length); j++) {
        if (/^l\.\d+/.test(lines[j])) { context.push(lines[j].replace(/^l\.\d+\s?/, '').trim()); break; }
      }
      // TeX's context line stops right where the problem is, so keep its end.
      if (context[0]) message += ` — near "${context[0].length > 80 ? `…${context[0].slice(-80)}` : context[0]}"`;
      if (!/Emergency stop|==> Fatal error occurred/.test(message)) {
        items.push({ level: 'error', file: projectFile(fle[1]) ?? fle[1], line: Number(fle[2]), message });
      }
      continue;
    }

    // Classic "! LaTeX Error" (when -file-line-error was not honoured)
    if (line.startsWith('! ')) {
      const ln = lines.slice(i + 1, i + 10).find((l) => /^l\.\d+/.test(l));
      items.push({ level: 'error', file: projectFile(currentFile()), line: ln ? Number(ln.match(/^l\.(\d+)/)[1]) : null, message: line.slice(2) });
      continue;
    }

    const warn = line.match(/^(?:LaTeX|Package|Class) (?:(\S+) )?Warning: (.*)$/);
    if (warn) {
      let message = warn[2];
      // Package warnings continue on lines starting with "(pkgname)".
      for (let j = i + 1; j < lines.length && /^\(\S+\)\s/.test(lines[j]); j++) {
        message += ' ' + lines[j].replace(/^\(\S+\)\s+/, '');
      }
      const ln = message.match(/on input line (\d+)/);
      items.push({
        level: 'warning',
        file: projectFile(currentFile()),
        line: ln ? Number(ln[1]) : null,
        message: (warn[1] ? `${warn[1]}: ` : '') + message.trim(),
      });
      continue;
    }

    const box = line.match(/^((?:Over|Under)full \\[hv]box \([^)]*\))(?: (?:in paragraph|in alignment|detected|has occurred while \\output is active)(?: at lines? (\d+))?)?/);
    if (box) {
      items.push({ level: 'typesetting', file: projectFile(currentFile()), line: box[2] ? Number(box[2]) : null, message: box[1] });
      continue;
    }

    // Track file nesting.
    for (let k = 0; k < line.length; k++) {
      const ch = line[k];
      if (ch === '(') {
        const m = line.slice(k).match(fileRe);
        if (m) { stack.push(m[1]); k += m[0].length - 1; } else stack.push(null);
      } else if (ch === ')') {
        stack.pop();
      }
    }
  }

  // Bibliography tool problems (BibTeX/Biber) show up in latexmk's summary.
  if (/I couldn't open (?:database|style) file/.test(log)) {
    items.push({ level: 'error', file: null, line: null, message: 'BibTeX could not open a .bib or .bst file.' });
  }

  // De-duplicate identical entries (latexmk runs TeX several times).
  const seen = new Set();
  return items.filter((e) => {
    const key = `${e.level}|${e.file}|${e.line}|${e.message}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}
