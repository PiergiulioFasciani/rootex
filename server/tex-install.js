// Installing missing LaTeX packages on the fly with tlmgr, like MiKTeX does. Used by the
// desktop app with its own TinyTeX (or any TeX Live the user can write to), when
// TEX_AUTO_INSTALL is on. Never used on shared servers, where TeX is managed by the admin.
import { execFile } from 'node:child_process';
import { config } from './config.js';

const MIRROR = 'https://mirror.ctan.org/systems/texlive/tlnet';
const failed = new Map(); // file name -> time we last failed to find or install it

function tlmgr(args, timeout = 300_000) {
  return new Promise((resolve) => {
    execFile(config.tlmgr, args, { timeout, maxBuffer: 16 * 1024 * 1024, windowsHide: true, shell: process.platform === 'win32' }, (err, stdout, stderr) => {
      resolve({ ok: !err, out: `${stdout || ''}\n${stderr || ''}` });
    });
  });
}

/** Files that TeX could not find, from a log: ['booktabs.sty', 'mathpazo.sty', 'ptmr8t.tfm', …]. */
export function missingTexFiles(log) {
  const out = new Set();
  const add = (f) => { if (f && /^[\w.+-]+$/.test(f)) out.add(f); };
  for (const m of log.matchAll(/File [`'‘]([^'’`]+)['’] not found/g)) add(m[1]);
  for (const m of log.matchAll(/! I can't find file [`'‘]([^'’`]+)['’]/g)) add(/\.\w+$/.test(m[1]) ? m[1] : `${m[1]}.tex`);
  for (const m of log.matchAll(/! Font [^=\n]+=([\w-]+)(?: at [\d.]+pt)? not loadable: Metric \(TFM\) file/g)) add(`${m[1]}.tfm`);
  for (const m of log.matchAll(/Package \w+ Error: (?:Unknown )?(?:class|package|file) [`'‘]?([\w-]+\.(?:sty|cls|tex|def|cfg|fd))/g)) add(m[1]);
  // a helper program latexmk could not run ("sh: 1: biber: not found", "'biber' is not recognized…", "Could not find biber")
  for (const m of log.matchAll(/\b(biber|makeindex|makeglossaries|xindy|bibtex8)['"]?:? (?:command )?not found|['"](biber|makeindex|makeglossaries|xindy)['"] is not recognized|(?:could not|can't) (?:find|run) (?:the )?(?:program )?['"]?(biber|makeindex|makeglossaries)\b/gi)) {
    out.add(`@bin:${(m[1] || m[2] || m[3]).toLowerCase()}`);
  }
  return [...out];
}

/** Which TeX Live packages contain these files. */
async function packagesFor(files) {
  const pkgs = new Set();
  const unknown = [];
  for (const f of files) {
    if (f.startsWith('@bin:')) { pkgs.add(f.slice(5)); continue; }
    const r = await tlmgr(['search', '--global', '--file', `/${f}`], 120_000);
    // Output: "package:\n\ttexmf-dist/tex/latex/package/file.sty"
    let current = null;
    let found = null;
    for (const line of r.out.split(/\r?\n/)) {
      const head = /^([\w.-]+):\s*$/.exec(line);
      if (head) { current = head[1]; continue; }
      if (current && line.trim().endsWith(`/${f}`)) {
        // prefer the package whose name matches the file, then the first one
        if (!found || current === f.replace(/\.\w+$/, '')) found = current;
      }
    }
    if (found) pkgs.add(found);
    else unknown.push(f);
  }
  return { packages: [...pkgs], unknown };
}

let queue = Promise.resolve();

/**
 * Try to install whatever the log says is missing. Returns
 * { tried: bool, packages: [...], installed: bool, message } — tried is false when there was
 * nothing (new) to install.
 */
export function installMissing(log, onStart) {
  if (!config.texAutoInstall) return Promise.resolve({ tried: false });
  const files = missingTexFiles(log).filter((f) => !(failed.get(f) > Date.now() - 10 * 60_000));
  if (!files.length) return Promise.resolve({ tried: false });
  const run = queue.catch(() => {}).then(async () => {
    const { packages, unknown } = await packagesFor(files);
    for (const f of unknown) failed.set(f, Date.now());
    if (!packages.length) return { tried: false, unknown };
    onStart?.(packages);
    let r = await tlmgr(['install', ...packages]);
    if (!r.ok && /older than remote repository|cannot be updated|repository.*not.*(found|accessible)|TLPDB::from_file could not/i.test(r.out)) {
      if (/older than remote repository/i.test(r.out)) {
        for (const f of files) failed.set(f, Date.now());
        return { tried: true, packages, installed: false, message: 'Your LaTeX is from last year and can no longer add packages. Update it from RooTeX’s menu: Help → Reinstall LaTeX.' };
      }
      r = await tlmgr(['--repository', MIRROR, 'install', ...packages]);
    }
    if (!r.ok) {
      for (const f of files) failed.set(f, Date.now());
      const offline = /could not get|connect|resolve|network|timed? ?out/i.test(r.out);
      return { tried: true, packages, installed: false, message: offline ? 'Could not download LaTeX packages: is this computer online?' : `Could not install ${packages.join(', ')}.` };
    }
    return { tried: true, packages, installed: true };
  });
  queue = run;
  return run;
}

