// Finding a LaTeX installation on this computer, or installing TinyTeX (a small TeX Live
// maintained by Posit, https://yihui.org/tinytex/) into the app's own folder.
// Plain Node: no Electron APIs, so it can be tested on its own.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFile, spawn } from 'node:child_process';

const WIN = process.platform === 'win32';
const exe = (name) => (WIN ? `${name}.exe` : name);
const REQUIRED = ['pdflatex', 'latexmk', 'kpsewhich'];

/** Newest-first subfolders of `dir` whose names are years (TeX Live installs: /usr/local/texlive/2026). */
function years(dir) {
  try { return fs.readdirSync(dir).filter((n) => /^\d{4}$/.test(n)).sort().reverse().map((n) => path.join(dir, n)); } catch { return []; }
}

/** Every folder where LaTeX programs might be, most likely first. */
export function candidateDirs({ ownDir, custom, env = process.env, home = os.homedir(), platform = process.platform, arch = process.arch } = {}) {
  const dirs = [];
  const add = (d) => { if (d && !dirs.includes(d)) dirs.push(d); };
  add(custom);
  if (ownDir) for (const d of tinyBins(ownDir)) add(d);
  if (platform === 'darwin') {
    add('/Library/TeX/texbin');
    for (const d of tinyBins(path.join(home, 'Library', 'TinyTeX'))) add(d);
    for (const y of years('/usr/local/texlive')) add(path.join(y, 'bin', 'universal-darwin'));
    add('/opt/homebrew/bin');
    add('/usr/local/bin');
  } else if (platform === 'win32') {
    for (const base of [env.APPDATA, env.ProgramData]) if (base) for (const d of tinyBins(path.join(base, 'TinyTeX'))) add(d);
    for (const drive of ['C:', 'D:']) for (const y of years(`${drive}\\texlive`)) { add(path.join(y, 'bin', 'windows')); add(path.join(y, 'bin', 'win64')); add(path.join(y, 'bin', 'win32')); }
    if (env.LOCALAPPDATA) add(path.join(env.LOCALAPPDATA, 'Programs', 'MiKTeX', 'miktex', 'bin', 'x64'));
    for (const pf of [env.ProgramFiles, env['ProgramFiles(x86)']]) if (pf) add(path.join(pf, 'MiKTeX', 'miktex', 'bin', 'x64'));
  } else {
    for (const d of tinyBins(path.join(home, '.TinyTeX'))) add(d);
    const a = arch === 'arm64' ? 'aarch64-linux' : 'x86_64-linux';
    for (const y of years('/usr/local/texlive')) add(path.join(y, 'bin', a));
    add('/usr/bin');
    add('/usr/local/bin');
  }
  for (const p of (env.PATH || env.Path || '').split(path.delimiter)) add(p);
  return dirs;
}

/** The bin/<platform> folders inside a TinyTeX (or TeX Live) root. */
export function tinyBins(root) {
  try {
    return fs.readdirSync(path.join(root, 'bin')).map((d) => path.join(root, 'bin', d)).filter((d) => fs.statSync(d).isDirectory());
  } catch { return []; }
}

const has = (dir, name) => { try { return fs.statSync(path.join(dir, exe(name))).isFile(); } catch { return false; } };

function run(cmd, args, opts = {}) {
  return new Promise((resolve) => {
    execFile(cmd, args, { timeout: 20_000, windowsHide: true, ...opts }, (err, stdout, stderr) => resolve({ ok: !err, out: `${stdout || ''}${stderr || ''}` }));
  });
}

/** Is there a Perl that latexmk can use? (MiKTeX does not bring one; TeX Live on Windows does.) */
async function perlFor(dir) {
  if (!WIN) return true;
  if (!/miktex/i.test(dir)) return true;
  return (await run('perl', ['-v'])).ok;
}

/**
 * The first usable LaTeX: { ok: true, bin, kind: 'own' | 'tinytex' | 'system', version, canInstallPackages }
 * or { ok: false, problems: [...] }.
 */
export async function findTex(opts = {}) {
  const problems = [];
  for (const dir of candidateDirs(opts)) {
    if (!REQUIRED.every((n) => has(dir, n))) continue;
    if (!(await perlFor(dir))) { problems.push('MiKTeX was found, but its latexmk needs Perl, which is not installed.'); continue; }
    const v = await run(path.join(dir, exe('pdflatex')), ['--version']);
    if (!v.ok) { problems.push(`LaTeX in ${dir} did not start.`); continue; }
    const own = opts.ownDir && dir.startsWith(opts.ownDir + path.sep);
    const tiny = own || /[\\/]\.?TinyTeX[\\/]/i.test(dir);
    return {
      ok: true, bin: dir, kind: own ? 'own' : tiny ? 'tinytex' : 'system',
      version: (/\((TeX Live \d{4}|MiKTeX [\d.]+)[^)]*\)/.exec(v.out) || [])[1] || v.out.split('\n')[0].trim(),
      // TinyTeX belongs to the user, so missing packages can be added as needed.
      canInstallPackages: tiny && (has(dir, 'tlmgr') || fs.existsSync(path.join(dir, 'tlmgr.bat'))),
      tlmgr: WIN ? path.join(dir, 'tlmgr.bat') : path.join(dir, 'tlmgr'),
    };
  }
  return { ok: false, problems };
}

// ------------------------------------------------------------------ installing TinyTeX

/** Where TinyTeX's prebuilt bundle for this computer is. */
export function tinytexUrl(platform = process.platform, arch = process.arch) {
  const base = 'https://github.com/rstudio/tinytex-releases/releases/download/daily/';
  if (platform === 'win32') return `${base}TinyTeX-1-windows.exe`;
  if (platform === 'darwin') return `${base}TinyTeX-1-darwin.tar.xz`;
  if (platform === 'linux') return `${base}TinyTeX-1-linux-${arch === 'arm64' ? 'arm64' : 'x86_64'}.tar.xz`;
  return null;
}

function spawnP(cmd, args, opts = {}) {
  return new Promise((resolve, reject) => {
    const p = spawn(cmd, args, { windowsHide: true, ...opts });
    let out = '';
    p.stdout?.on('data', (d) => { out += d; });
    p.stderr?.on('data', (d) => { out += d; });
    p.on('error', reject);
    p.on('close', (code) => (code === 0 ? resolve(out) : reject(new Error(out.trim().split('\n').slice(-3).join(' ') || `exit ${code}`))));
  });
}

/**
 * Download and unpack TinyTeX into `<home>/TinyTeX`. onProgress({ phase, received, total }).
 * phases: 'download' → 'unpack' → 'finish' → 'done'. Pass an AbortSignal to cancel.
 */
export async function installTinyTeX(home, { onProgress = () => {}, signal, fetchImpl = fetch, url = tinytexUrl() } = {}) {
  if (!url) throw new Error('There is no ready-made LaTeX for this kind of computer. Please install TeX Live yourself.');
  fs.mkdirSync(home, { recursive: true });
  const file = path.join(home, `TinyTeX-download${url.endsWith('.exe') ? '.exe' : '.tar.xz'}`);
  const tmp = path.join(home, 'TinyTeX-unpacking');
  const dest = path.join(home, 'TinyTeX');

  // 1. download
  const res = await fetchImpl(url, { signal, redirect: 'follow' });
  if (!res.ok || !res.body) throw new Error(`The download failed (HTTP ${res.status}).`);
  const total = Number(res.headers.get('content-length')) || 0;
  let received = 0;
  const out = fs.createWriteStream(file);
  try {
    for await (const chunk of res.body) {
      if (signal?.aborted) throw new Error('Cancelled.');
      received += chunk.length;
      if (!out.write(chunk)) await new Promise((r) => out.once('drain', r));
      onProgress({ phase: 'download', received, total });
    }
  } finally {
    await new Promise((r) => out.end(r));
  }
  if (signal?.aborted) throw new Error('Cancelled.');

  // 2. unpack into a scratch folder, then swap it in
  onProgress({ phase: 'unpack' });
  fs.rmSync(tmp, { recursive: true, force: true });
  fs.mkdirSync(tmp, { recursive: true });
  try {
    if (file.endsWith('.exe')) await spawnP(file, ['-y'], { cwd: tmp });
    else {
      try { await spawnP('tar', ['-xf', file, '-C', tmp]); } catch (err) {
        if (process.platform === 'linux') throw new Error(`Could not unpack LaTeX (${err.message}). Install the "xz-utils" (Debian/Ubuntu) or "xz" (Fedora) package and try again.`);
        throw err;
      }
    }
    const root = ['TinyTeX', '.TinyTeX'].map((n) => path.join(tmp, n)).find((p) => fs.existsSync(p));
    if (!root) throw new Error('The LaTeX download did not contain what we expected.');
    fs.rmSync(dest, { recursive: true, force: true });
    fs.renameSync(root, dest);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
    fs.rmSync(file, { force: true });
  }

  // 3. finishing touches (need the internet; not fatal if they fail)
  onProgress({ phase: 'finish' });
  const bin = tinyBins(dest)[0];
  if (!bin) throw new Error('LaTeX was unpacked but its programs are missing.');
  const tlmgr = WIN ? path.join(bin, 'tlmgr.bat') : path.join(bin, 'tlmgr');
  const tl = (args) => spawnP(tlmgr, args, { shell: WIN, timeout: 10 * 60_000 }).catch((e) => e.message);
  await tl(['postaction', 'install', 'script', 'xetex']);
  // SyncTeX (click in the PDF to find the source) and the index tools are not in the bundle.
  await tl(['install', 'synctex', 'makeindex', 'latexmk']);
  onProgress({ phase: 'done' });
  return bin;
}
