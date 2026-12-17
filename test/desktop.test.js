// The server's desktop-app features: automatic sign-in of the computer's owner, and missing
// LaTeX packages installed on the fly (with a stand-in for tlmgr).
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { missingTexFiles } from '../server/tex-install.js';
import { compareVersions } from '../desktop/version.js';

const hasTeX = spawnSync('latexmk', ['-v']).status === 0;
const PORT = 4000 + Math.floor(Math.random() * 90);
const BASE = `http://127.0.0.1:${PORT}`;
const TOKEN = 'a'.repeat(43);
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'rootex-desktop-'));
const pkgDir = path.join(tmp, 'texinputs');
let server;

before(async () => {
  fs.mkdirSync(pkgDir);
  // A stand-in for tlmgr: "search" finds rootexdemo.sty in the package "rootexdemo",
  // "install" puts a working rootexdemo.sty where TeX looks.
  const fake = path.join(tmp, 'tlmgr');
  fs.writeFileSync(fake, `#!/bin/sh
echo "$@" >> "${tmp}/tlmgr-calls"
if [ "$1" = search ]; then
  case "$4" in */rootexdemo.sty) printf 'rootexdemo:\\n\\ttexmf-dist/tex/latex/rootexdemo/rootexdemo.sty\\n' ;; esac
  exit 0
fi
if [ "$1" = install ]; then
  printf '\\\\ProvidesPackage{rootexdemo}\\n\\\\newcommand\\\\rootexdemo{It works}\\n' > "${pkgDir}/rootexdemo.sty"
  exit 0
fi
exit 1
`);
  fs.chmodSync(fake, 0o755);
  server = spawn(process.execPath, ['--disable-warning=ExperimentalWarning', 'server/index.js'], {
    env: {
      ...process.env, PORT: String(PORT), HOST: '127.0.0.1', DATA_DIR: path.join(tmp, 'data'),
      ROOTEX_DESKTOP_TOKEN: TOKEN, TEX_AUTO_INSTALL: 'true', TLMGR: fake, TEXINPUTS: `${pkgDir}${path.delimiter}`,
    },
    stdio: 'ignore',
  });
  for (let i = 0; i < 50; i++) {
    try { await fetch(`${BASE}/api/auth/config`); return; } catch { await new Promise((r) => setTimeout(r, 100)); }
  }
});

after(() => { server?.kill(); fs.rmSync(tmp, { recursive: true, force: true }); });

let cookie = '';
async function call(method, url, body) {
  const raw = Buffer.isBuffer(body);
  const res = await fetch(BASE + url, {
    method, redirect: 'manual',
    headers: { ...(raw ? {} : { 'Content-Type': 'application/json' }), 'X-Rootex': '1', cookie },
    body: raw ? body : body ? JSON.stringify(body) : undefined,
  });
  const set = res.headers.get('set-cookie');
  if (set) cookie = set.split(';')[0];
  const text = await res.text();
  let data = text;
  try { data = JSON.parse(text); } catch { /* not JSON */ }
  return { status: res.status, data, headers: res.headers };
}

test('the desktop window signs in as the owner with the app’s secret', async () => {
  assert.equal((await call('GET', '/api/auth/desktop?token=wrong')).status, 403);
  cookie = '';
  const r = await call('GET', `/api/auth/desktop?token=${TOKEN}&name=Marco%20Rossi&next=/project/x`);
  assert.equal(r.status, 302);
  assert.equal(r.headers.get('location'), '/project/x');
  const me = (await call('GET', '/api/auth/me')).data.user;
  assert.equal(me.name, 'Marco Rossi');
  assert.equal(me.isAdmin, true);
  assert.equal(me.desktopOwner, true);
  // signing in again reuses the same account
  await call('GET', `/api/auth/desktop?token=${TOKEN}&next=//evil.example`);
  assert.equal((await call('GET', '/api/auth/me')).data.user.id, me.id);
  // the owner can choose an email and password later, without a current password
  assert.equal((await call('PATCH', '/api/auth/me', { email: 'marco@example.org' })).status, 400);
  const u = (await call('PATCH', '/api/auth/me', { email: 'marco@example.org', newPassword: 'a-new-password' })).data.user;
  assert.equal(u.email, 'marco@example.org');
  assert.equal(u.desktopOwner, false);
  cookie = '';
  assert.equal((await call('POST', '/api/auth/login', { email: 'marco@example.org', password: 'a-new-password' })).status, 200);
});

test('missing LaTeX packages are installed while compiling', { skip: !hasTeX && 'needs latexmk' }, async () => {
  const p = (await call('POST', '/api/projects', { name: 'Needs a package', template: 'blank' })).data.project.id;
  await call('PUT', `/api/projects/${p}/file?path=main.tex`, Buffer.from('\\documentclass{article}\n\\usepackage{rootexdemo}\n\\begin{document}\n\\rootexdemo\n\\end{document}\n'));
  const r = (await call('POST', `/api/projects/${p}/compile`, {})).data;
  assert.equal(r.pdf, true, JSON.stringify(r.errors));
  assert.ok(r.errors.some((e) => /Installed the LaTeX package rootexdemo/.test(e.message)));
  const calls = fs.readFileSync(path.join(tmp, 'tlmgr-calls'), 'utf8');
  assert.match(calls, /search --global --file \/rootexdemo\.sty/);
  assert.match(calls, /install rootexdemo/);
});

test('reading missing files from TeX logs', () => {
  const log = `! LaTeX Error: File \`booktabs.sty' not found.
! I can't find file \`chapters/intro'.
! Font T1/ptm/m/n/10=ptmr8t at 10pt not loadable: Metric (TFM) file not found.
sh: 1: biber: not found`;
  // a project's own missing file (chapters/intro) is not something to install
  assert.deepEqual(missingTexFiles(log).sort(), ['@bin:biber', 'booktabs.sty', 'ptmr8t.tfm']);
});

test('comparing versions for updates', () => {
  assert.equal(compareVersions('v0.3.0', '0.2.9'), 1);
  assert.equal(compareVersions('0.2.0', '0.2.0'), 0);
  assert.equal(compareVersions('0.10.0', '0.9.1'), 1);
  assert.equal(compareVersions('v0.2.0-beta.1', '0.2.1'), -1);
});
