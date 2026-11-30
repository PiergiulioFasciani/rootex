// End-to-end tests: boots a real server on a temporary data directory and exercises
// accounts, permissions, files, live collaboration and compilation.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import * as Y from 'yjs';
import { WebsocketProvider } from 'y-websocket';
import WebSocket from 'ws';
import { spawnSync } from 'node:child_process';

// Compile and SyncTeX tests need a TeX installation (latexmk + synctex). Without one they are skipped.
const hasTeX = spawnSync('latexmk', ['-v']).status === 0 && spawnSync('synctex', ['help']).error === undefined;
const needsTeX = hasTeX ? {} : { skip: 'latexmk/TeX Live not installed' };

const PORT = 3900 + Math.floor(Math.random() * 90);
const BASE = `http://127.0.0.1:${PORT}`;
const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'rootex-test-'));
let server;

before(async () => {
  server = spawn(process.execPath, ['--disable-warning=ExperimentalWarning', 'server/index.js'], {
    env: { ...process.env, PORT: String(PORT), HOST: '127.0.0.1', DATA_DIR: dataDir, HISTORY_IDLE_SECONDS: '1' },
    stdio: ['ignore', 'pipe', 'inherit'],
  });
  await new Promise((resolve) => server.stdout.on('data', (d) => { if (String(d).includes('running')) resolve(); }));
});

after(() => {
  server.stdout.destroy();
  server.kill('SIGTERM');
  server.unref();
  fs.rmSync(dataDir, { recursive: true, force: true });
});

function client() {
  let cookie = '';
  const call = async (method, url, body, raw = false) => {
    const res = await fetch(BASE + url, {
      method,
      headers: { 'X-Rootex': '1', cookie, ...(body && !raw ? { 'Content-Type': 'application/json' } : {}) },
      body: body ? (raw ? body : JSON.stringify(body)) : undefined,
    });
    const set = res.headers.get('set-cookie');
    if (set) cookie = set.split(';')[0];
    const type = res.headers.get('content-type') || '';
    const data = type.includes('json') ? await res.json() : await res.arrayBuffer();
    return { status: res.status, data };
  };
  return { call, get cookie() { return cookie; } };
}

const alice = client();
const bob = client();
const carol = client();
let projectId;

test('first user becomes admin; invite-only sign-up blocks strangers', async () => {
  const r = await alice.call('POST', '/api/auth/register', { email: 'alice@uni.it', name: 'Alice', password: 'password1' });
  assert.equal(r.status, 200);
  assert.equal(r.data.user.isAdmin, true);
  const blocked = await carol.call('POST', '/api/auth/register', { email: 'carol@else.com', name: 'Carol', password: 'password1' });
  assert.equal(blocked.status, 403);
});

test('owner creates a project from a template and invites by email', async () => {
  const r = await alice.call('POST', '/api/projects', { name: 'Paper', template: 'paper', layout: 'split' });
  projectId = r.data.project.id;
  const files = await alice.call('GET', `/api/projects/${projectId}/files`);
  assert.ok(files.data.files.some((f) => f.path === 'sections/model.tex'));

  const inv = await alice.call('POST', `/api/projects/${projectId}/members`, { email: 'bob@uni.it', role: 'viewer' });
  assert.equal(inv.data.pending, true);
  // Bob can now sign up (invited) and immediately sees the project.
  const reg = await bob.call('POST', '/api/auth/register', { email: 'bob@uni.it', name: 'Bob', password: 'password1' });
  assert.equal(reg.status, 200);
  const list = await bob.call('GET', '/api/projects');
  assert.equal(list.data.projects[0].role, 'viewer');
});

test('viewers cannot modify files; non-members cannot see the project', async () => {
  const w = await bob.call('POST', `/api/projects/${projectId}/files`, { path: 'x.tex' });
  assert.equal(w.status, 403);
  await alice.call('PUT', '/api/admin/settings', { signupMode: 'open' });
  await carol.call('POST', '/api/auth/register', { email: 'carol@else.com', name: 'Carol', password: 'password1' });
  const r = await carol.call('GET', `/api/projects/${projectId}`);
  assert.equal(r.status, 404);
});

test('share link grants a role', async () => {
  const link = await alice.call('POST', `/api/projects/${projectId}/links`, { role: 'editor' });
  const j = await carol.call('POST', `/api/join/${link.data.token}`);
  assert.equal(j.data.projectId, projectId);
  const r = await carol.call('GET', `/api/projects/${projectId}`);
  assert.equal(r.data.project.role, 'editor');
});

test('path traversal is rejected', async () => {
  const r = await alice.call('GET', `/api/projects/${projectId}/file?path=../../rootex.db`);
  assert.equal(r.status, 400);
});

function connect(who, file) {
  const doc = new Y.Doc();
  class CookieWS extends WebSocket {
    constructor(url) { super(url, { headers: { cookie: who.cookie, origin: BASE } }); }
  }
  const provider = new WebsocketProvider(`ws://127.0.0.1:${PORT}/ws/doc`, `${projectId}/${encodeURIComponent(file)}`, doc, { WebSocketPolyfill: CookieWS, disableBc: true });
  return { doc, provider, text: doc.getText('content') };
}
const synced = (p) => new Promise((r) => (p.synced ? r() : p.once('sync', (s) => s && r())));
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

test('live collaboration: edits sync, viewer edits are ignored, text persists', async () => {
  const a = connect(alice, 'main.tex');
  const c = connect(carol, 'main.tex');
  const b = connect(bob, 'main.tex');
  await Promise.all([synced(a.provider), synced(c.provider), synced(b.provider)]);
  assert.match(a.text.toString(), /documentclass/);

  a.text.insert(0, '% hello from alice\n');
  c.text.insert(0, '% hello from carol\n');
  b.text.insert(0, '% viewer vandalism\n');
  await wait(600);
  assert.equal(a.text.toString(), c.text.toString());
  assert.match(a.text.toString(), /alice/);
  assert.match(a.text.toString(), /carol/);
  assert.doesNotMatch(a.text.toString(), /vandalism/);

  await wait(1200); // debounce save
  const raw = await alice.call('GET', `/api/projects/${projectId}/file?path=main.tex`);
  assert.match(Buffer.from(raw.data).toString(), /hello from carol/);
  for (const x of [a, b, c]) { x.provider.destroy(); x.doc.destroy(); }
});

test('compile produces a PDF and resolves references and citations', needsTeX, async () => {
  const r = await carol.call('POST', `/api/projects/${projectId}/compile`, {});
  assert.equal(r.data.pdf, true, JSON.stringify(r.data.errors));
  const pdf = await bob.call('GET', `/api/projects/${projectId}/output/pdf`);
  assert.equal(Buffer.from(pdf.data).subarray(0, 4).toString(), '%PDF');
  assert.ok(!r.data.errors.some((e) => /undefined/i.test(e.message)), JSON.stringify(r.data.errors));
});

test('compile errors point at the right file and line', needsTeX, async () => {
  await alice.call('PUT', `/api/projects/${projectId}/file?path=sections/model.tex`, Buffer.from('\\section{Model}\nOops \\undefinedmacro here\n'), true);
  const r = await alice.call('POST', `/api/projects/${projectId}/compile`, {});
  const err = r.data.errors.find((e) => e.level === 'error');
  assert.equal(err.file, 'sections/model.tex');
  assert.equal(err.line, 2);
});

test('rename keeps the main file pointer; removing a member revokes access', async () => {
  await alice.call('POST', `/api/projects/${projectId}/move`, { from: 'main.tex', to: 'paper.tex' });
  const p = await alice.call('GET', `/api/projects/${projectId}`);
  assert.equal(p.data.project.mainFile, 'paper.tex');
  const members = await alice.call('GET', `/api/projects/${projectId}/members`);
  const carolId = members.data.members.find((m) => m.email === 'carol@else.com').id;
  await alice.call('DELETE', `/api/projects/${projectId}/members/${carolId}`);
  const r = await carol.call('GET', `/api/projects/${projectId}`);
  assert.equal(r.status, 404);
});

test('zip export and import round-trip', async () => {
  const zip = await alice.call('GET', `/api/projects/${projectId}/download.zip`);
  const imp = await alice.call('POST', '/api/projects/import?name=Copy', Buffer.from(zip.data), true);
  assert.equal(imp.status, 200);
  assert.equal(imp.data.project.mainFile, 'paper.tex');
});

test('outline follows \\input and numbers headings like LaTeX', async () => {
  const { data } = await alice.call('POST', '/api/projects', { name: 'Outline', template: 'paper', layout: 'split' });
  const id = data.project.id;
  await alice.call('PUT', `/api/projects/${id}/file?path=sections/model.tex`, Buffer.from('\\section{Model}\n\\subsection{Setup \\emph{basics}}\n% \\section{Commented out}\n\\subsection*{Aside}\n'), true);
  const o = (await alice.call('GET', `/api/projects/${id}/outline`)).data.outline;
  const titles = o.map((e) => `${e.number} ${e.title} @${e.file}:${e.line}`);
  assert.deepEqual(titles, [
    '1 Introduction @sections/introduction.tex:1',
    '2 Model @sections/model.tex:1',
    '2.1 Setup basics @sections/model.tex:2',
    ' Aside @sections/model.tex:4',
  ]);
});

test('history: baseline, automatic snapshot after edits, diff, restore', async () => {
  const { data } = await alice.call('POST', '/api/projects', { name: 'History', template: 'blank' });
  const id = data.project.id;
  let h = (await alice.call('GET', `/api/projects/${id}/history`)).data.snapshots;
  assert.equal(h.length, 1);
  assert.equal(h[0].kind, 'created');
  const original = Buffer.from((await alice.call('GET', `/api/projects/${id}/file?path=main.tex`)).data).toString();

  await alice.call('PUT', `/api/projects/${id}/file?path=main.tex`, Buffer.from(original.replace('Start writing here.', 'A brand new sentence.')), true);
  await wait(1800); // automatic snapshot after 1s idle (test setting)
  h = (await alice.call('GET', `/api/projects/${id}/history`)).data.snapshots;
  assert.equal(h[0].kind, 'auto');
  assert.equal(h[0].summary.files, 1);
  assert.equal(h[0].summary.added, 1);
  assert.equal(h[0].authors[0].name, 'Alice');

  const files = (await alice.call('GET', `/api/projects/${id}/history/${h[0].id}/files`)).data;
  assert.deepEqual(files.changes.map((c) => [c.path, c.status]), [['main.tex', 'modified']]);

  // Named version, then restore the baseline.
  await alice.call('POST', `/api/projects/${id}/history`, { label: 'Before restore test' });
  const baseline = h[h.length - 1].id;
  const r = await alice.call('POST', `/api/projects/${id}/history/${baseline}/restore`, {});
  assert.deepEqual(r.data.changed, ['main.tex']);
  const now = Buffer.from((await alice.call('GET', `/api/projects/${id}/file?path=main.tex`)).data).toString();
  assert.equal(now, original);
  h = (await alice.call('GET', `/api/projects/${id}/history`)).data.snapshots;
  assert.equal(h[0].kind, 'restore');
  assert.ok(h.some((s) => s.label === 'Before restore test'));
  // Viewers can read history but not restore.
  const v = await bob.call('POST', `/api/projects/${id}/history/${baseline}/restore`, {});
  assert.equal(v.status, 404); // bob is not a member of this project at all
});

test('SyncTeX maps source to PDF and back', needsTeX, async () => {
  const { data } = await alice.call('POST', '/api/projects', { name: 'Sync', template: 'paper', layout: 'split' });
  const id = data.project.id;
  const c = await alice.call('POST', `/api/projects/${id}/compile`, {});
  assert.equal(c.data.pdf, true);
  const fwd = (await alice.call('GET', `/api/projects/${id}/sync/pdf?file=sections/model.tex&line=4`)).data;
  assert.ok(fwd.boxes.length > 0 && fwd.boxes[0].page === 1, JSON.stringify(fwd));
  const b = fwd.boxes[0];
  const back = (await alice.call('GET', `/api/projects/${id}/sync/code?page=${b.page}&x=${b.h + 5}&y=${b.v - 2}`)).data;
  assert.equal(back.hit.file, 'sections/model.tex');
  assert.ok(Math.abs(back.hit.line - 4) <= 2, JSON.stringify(back));
});

test('word count API uses project settings and live text', async () => {
  const { data } = await alice.call('POST', '/api/projects', { name: 'Counting', template: 'paper', layout: 'split' });
  const id = data.project.id;
  const p = (await alice.call('GET', `/api/projects/${id}`)).data;
  assert.equal(p.project.spellLang, 'en-US');
  assert.equal(p.project.wordCount.unit, 'words');
  const r1 = (await alice.call('GET', `/api/projects/${id}/wordcount`)).data;
  assert.ok(r1.total_words > 30, `total ${r1.total_words}`);
  assert.ok(r1.sections.some((s) => s.title === 'Model' && s.number === '2'));
  assert.equal(r1.counts.tables, 1);
  // Exclude headings and set a limit; settings are stored on the project.
  await alice.call('PATCH', `/api/projects/${id}`, { wordCount: { counted: r1.counted_categories.filter((c) => c !== 'heading').concat(r1.counted_kinds), limit: 5000 } });
  const r2 = (await alice.call('GET', `/api/projects/${id}/wordcount`)).data;
  assert.equal(r2.limit, 5000);
  assert.equal(r2.by_category.heading > 0 && !r2.counted_categories.includes('heading'), true);
  assert.ok(r2.total_words < r1.total_words);
  const csv = await alice.call('GET', `/api/projects/${id}/wordcount?format=csv`);
  assert.match(Buffer.from(csv.data).toString(), /^file,unit,section_id/);
  // Language is detected from babel.
  await alice.call('PUT', `/api/projects/${id}/file?path=main.tex`, Buffer.from('\\documentclass{article}\n\\usepackage[english,italian]{babel}\n\\begin{document}\nCiao.\n\\end{document}\n'), true);
  assert.equal((await alice.call('GET', `/api/projects/${id}`)).data.project.spellLang, 'it');
});

test('personal dictionary', async () => {
  await alice.call('POST', '/api/me/words', { word: 'RooTeX' });
  await alice.call('POST', '/api/me/words', { word: 'Blanchard' });
  assert.deepEqual((await alice.call('GET', '/api/me/words')).data.words, ['Blanchard', 'RooTeX']);
  await alice.call('DELETE', '/api/me/words/Blanchard');
  assert.deepEqual((await alice.call('GET', '/api/me/words')).data.words, ['RooTeX']);
});

test('grammar: off by default, then proxied to a LanguageTool server', async () => {
  const http = await import('node:http');
  // Stand-in for LanguageTool's /v2/check: flags "are a" and reports offsets in the annotated text.
  let lastForm = null;
  const mock = http.createServer((req, res) => {
    let body = '';
    req.on('data', (c) => { body += c; });
    req.on('end', () => {
      lastForm = new URLSearchParams(body);
      const ann = JSON.parse(lastForm.get('data')).annotation;
      const full = ann.map((a) => a.text ?? a.markup).join('');
      const at = full.indexOf('are a');
      res.setHeader('Content-Type', 'application/json');
      res.end(JSON.stringify({ matches: at < 0 ? [] : [{ offset: at, length: 3, message: 'Did you mean "is"?', replacements: [{ value: 'is' }], rule: { id: 'AGREEMENT', issueType: 'grammar', category: { name: 'Grammar' } } }] }));
    });
  }).listen(0);
  await new Promise((r) => mock.once('listening', r));
  const { data } = await alice.call('POST', '/api/projects', { name: 'Grammar', template: 'blank' });
  const id = data.project.id;
  const ann = JSON.stringify({ annotation: [{ markup: '\\textbf{' }, { text: 'This are a test' }, { markup: '}' }] });
  assert.equal((await alice.call('GET', '/api/grammar/status')).data.enabled, false);
  assert.equal((await alice.call('POST', `/api/projects/${id}/grammar`, { data: ann })).status, 409);
  await alice.call('PUT', '/api/admin/grammar', { mode: 'custom', url: `http://127.0.0.1:${mock.address().port}` });
  assert.equal((await alice.call('GET', '/api/grammar/status')).data.enabled, true);
  const r = (await alice.call('POST', `/api/projects/${id}/grammar`, { data: ann, language: 'en-GB' })).data;
  assert.equal(r.matches.length, 1);
  assert.equal(r.matches[0].offset, '\\textbf{This '.length);
  assert.deepEqual(r.matches[0].replacements, ['is']);
  assert.equal(lastForm.get('language'), 'en-GB');
  mock.close();
});

test('project-wide search and replace', async () => {
  const p = (await alice.call('POST', '/api/projects', { name: 'Search', template: 'paper', layout: 'split' })).data.project.id;
  const s = await alice.call('POST', `/api/projects/${p}/search`, { q: 'model' });
  assert.equal(s.status, 200);
  assert.ok(s.data.total >= 3, 'case-insensitive by default');
  assert.ok(s.data.files.some((f) => f.path === 'main.tex') && s.data.files.some((f) => f.path === 'sections/introduction.tex'));
  const m = s.data.matches.find((x) => x.path === 'sections/introduction.tex');
  assert.equal(m.match.toLowerCase(), 'model');
  assert.ok(m.line >= 1 && m.col >= 0);

  const cased = await alice.call('POST', `/api/projects/${p}/search`, { q: 'Model', matchCase: true, wholeWord: true });
  assert.ok(cased.data.total < s.data.total && cased.data.matches.every((x) => x.match === 'Model'));
  const bad = await alice.call('POST', `/api/projects/${p}/search`, { q: '(', regex: true });
  assert.equal(bad.status, 400);
  assert.match(bad.data.error, /regular expression/);
  const slow = await alice.call('POST', `/api/projects/${p}/search`, { q: '(a+)+$', regex: true });
  assert.ok([200, 400].includes(slow.status), 'pathological patterns time out instead of hanging');

  // Viewers can search but not replace.
  const one = await alice.call('POST', `/api/projects/${p}/replace`, { q: 'model', replacement: 'framework', occurrence: { path: m.path, offset: m.offset, length: m.length } });
  assert.equal(one.data.count, 1);
  const all = await alice.call('POST', `/api/projects/${p}/replace`, { q: '\\bCalibration\\b', regex: true, replacement: '$& (benchmark)' });
  assert.ok(all.data.count >= 1);
  const main = Buffer.from((await alice.call('GET', `/api/projects/${p}/file?path=sections/model.tex`)).data).toString();
  assert.match(main, /Calibration \(benchmark\)/);
  const intro = Buffer.from((await alice.call('GET', `/api/projects/${p}/file?path=sections/introduction.tex`)).data).toString();
  assert.match(intro, /framework/);
  const literal = await alice.call('POST', `/api/projects/${p}/replace`, { q: 'framework', replacement: 'cost $1 x' });
  assert.equal(literal.data.count, 1);
  const intro2 = Buffer.from((await alice.call('GET', `/api/projects/${p}/file?path=sections/introduction.tex`)).data).toString();
  assert.match(intro2, /cost \$1 x/, 'replacement text is literal unless regex is on');
});

test('email: verification, invitations, password reset', async () => {
  const outbox = path.join(dataDir, 'outbox');
  const mails = () => (fs.existsSync(outbox) ? fs.readdirSync(outbox).sort().map((f) => JSON.parse(fs.readFileSync(path.join(outbox, f), 'utf8'))) : []);
  const linkIn = (m, kind) => m.text.match(new RegExp(`https?://\\S+/${kind}\\?token=([\\w-]+)`))[1];

  assert.equal((await bob.call('PUT', '/api/admin/mail', { mode: 'outbox' })).status, 403, 'admins only');
  assert.equal((await alice.call('PUT', '/api/admin/mail', { mode: 'outbox' })).status, 200);
  const test = await alice.call('POST', '/api/admin/mail/test', {});
  assert.equal(test.data.to, 'alice@uni.it');

  // Inviting a new address sends an email with a sign-up link.
  const p = (await alice.call('POST', '/api/projects', { name: 'Mailed', template: 'blank' })).data.project.id;
  const inv = await alice.call('POST', `/api/projects/${p}/members`, { email: 'dave@uni.it', role: 'editor' });
  assert.equal(inv.data.emailed, true);
  const invite = mails().at(-1);
  assert.equal(invite.to, 'dave@uni.it');
  assert.match(invite.subject, /Alice invited you to “Mailed”/);
  assert.match(invite.text, /\/register\?email=dave%40uni\.it/);

  // Dave signs up: until he confirms his address he can't use the app or take up the invitation.
  const dave = client();
  const reg = await dave.call('POST', '/api/auth/register', { email: 'dave@uni.it', name: 'Dave', password: 'password1' });
  assert.equal(reg.data.user.emailVerified, false);
  assert.equal((await dave.call('GET', '/api/projects')).status, 403);
  const verify = mails().at(-1);
  assert.equal(verify.to, 'dave@uni.it');
  const ok = await dave.call('POST', '/api/auth/verify', { token: linkIn(verify, 'verify') });
  assert.equal(ok.data.user.emailVerified, true);
  assert.ok((await dave.call('GET', '/api/projects')).data.projects.some((x) => x.id === p), 'invitation claimed after verification');
  assert.equal((await dave.call('POST', '/api/auth/verify', { token: linkIn(verify, 'verify') })).status, 400, 'links work once');

  // Forgotten password: same answer whether or not the account exists.
  const before = mails().length;
  const unknown = await carol.call('POST', '/api/auth/forgot', { email: 'nobody@uni.it' });
  assert.deepEqual(unknown.data, { ok: true, mail: true });
  assert.equal(mails().length, before);
  await carol.call('POST', '/api/auth/forgot', { email: 'dave@uni.it' });
  const reset = mails().at(-1);
  assert.match(reset.subject, /Reset your RooTeX password/);
  const stranger = client();
  assert.equal((await stranger.call('POST', '/api/auth/reset', { token: linkIn(reset, 'reset'), password: 'short' })).status, 400);
  const done = await stranger.call('POST', '/api/auth/reset', { token: linkIn(reset, 'reset'), password: 'new-password-2' });
  assert.equal(done.data.user.email, 'dave@uni.it');
  assert.equal((await dave.call('GET', '/api/projects')).status, 401, 'old sessions end after a reset');
  assert.equal((await client().call('POST', '/api/auth/login', { email: 'dave@uni.it', password: 'new-password-2' })).status, 200);

  // Admin reset links work without email.
  const users = (await alice.call('GET', '/api/admin/users')).data.users;
  const link = await alice.call('POST', `/api/admin/users/${users.find((u) => u.email === 'dave@uni.it').id}/reset-link`, {});
  assert.match(link.data.url, /\/reset\?token=/);

  assert.equal((await alice.call('PUT', '/api/admin/mail', { mode: 'off' })).status, 200);
  assert.equal((await carol.call('POST', '/api/auth/forgot', { email: 'dave@uni.it' })).data.mail, false);
});

test('review: comments, and reviewers can only suggest', async () => {
  const p = (await alice.call('POST', '/api/projects', { name: 'Review', template: 'blank' })).data.project.id;
  await alice.call('POST', `/api/projects/${p}/members`, { email: 'bob@uni.it', role: 'reviewer' });
  await alice.call('POST', `/api/projects/${p}/members`, { email: 'dave@uni.it', role: 'viewer' });
  const dave = client();
  await dave.call('POST', '/api/auth/login', { email: 'dave@uni.it', password: 'new-password-2' });

  const open = (who, file) => {
    const doc = new Y.Doc();
    class CookieWS extends WebSocket { constructor(url) { super(url, { headers: { cookie: who.cookie, origin: BASE } }); } }
    const provider = new WebsocketProvider(`ws://127.0.0.1:${PORT}/ws/doc`, `${p}/${file}`, doc, { WebSocketPolyfill: CookieWS, disableBc: true });
    return { doc, provider, text: doc.getText('content'), map: doc.getMap('suggestions') };
  };
  const a = open(alice, 'main.tex');
  const b = open(bob, 'main.tex');
  await Promise.all([synced(a.provider), synced(b.provider)]);
  const rel = (t, i, assoc) => Y.relativePositionToJSON(Y.createRelativePositionFromTypeIndex(t, i, assoc));
  const bobId = (await bob.call('GET', '/api/auth/me')).data.user.id;
  const original = a.text.toString();

  // Comments: reviewers can comment, viewers can't; anchors follow the text.
  const at = original.indexOf('begin{document}');
  const anchor = { start: rel(a.text, at, 0), end: rel(a.text, at + 15, -1) };
  assert.equal((await dave.call('POST', `/api/projects/${p}/comments`, { path: 'main.tex', anchor, quote: 'begin{document}', body: 'hi' })).status, 403);
  const t = (await alice.call('POST', `/api/projects/${p}/comments`, { path: 'main.tex', anchor, quote: 'begin{document}', body: 'Is this right?' })).data.thread;
  assert.equal(t.messages[0].body, 'Is this right?');
  assert.equal((await bob.call('POST', `/api/projects/${p}/comments/${t.id}/replies`, { body: 'Looks fine.' })).status, 200);
  assert.equal((await bob.call('PATCH', `/api/projects/${p}/comments/${t.id}`, { resolved: true })).status, 200);
  let threads = (await dave.call('GET', `/api/projects/${p}/comments`)).data.threads;
  assert.equal(threads[0].messages.length, 2);
  assert.equal(threads[0].resolved.by.name, 'Bob');
  assert.equal((await bob.call('DELETE', `/api/projects/${p}/comments/${t.id}`)).status, 403, "reviewers can't delete others' threads");
  a.text.insert(0, '% a new first line\n');
  await wait(300);
  const moved = Y.createAbsolutePositionFromRelativePosition(Y.createRelativePositionFromJSON(threads[0].anchor.start), a.doc).index;
  assert.equal(moved, at + '% a new first line\n'.length, 'the anchor moved with the text');

  // A reviewer's plain edit is refused by the server…
  const base = a.text.toString();
  const closed = new Promise((resolve) => b.provider.on('connection-close', (ev) => resolve(ev?.code)));
  b.text.insert(0, 'VANDAL ');
  assert.equal(await closed, 4009, 'the server tells the client to start again from its copy');
  await wait(200);
  assert.equal(a.text.toString(), base, 'plain insertions are not accepted from reviewers');
  b.provider.destroy(); b.doc.destroy();

  // …but a recorded suggestion is accepted, and so is marking text for deletion.
  const b2 = open(bob, 'main.tex');
  await synced(b2.provider);
  const pos = b2.text.toString().indexOf('\\end{document}');
  b2.doc.transact(() => {
    b2.text.insert(pos, 'Suggested words.\n');
    b2.map.set('s1', { id: 's1', kind: 'ins', start: rel(b2.text, pos, 0), end: rel(b2.text, pos + 17, -1), by: bobId, at: Date.now() });
  });
  b2.doc.transact(() => {
    b2.map.set('s2', { id: 's2', kind: 'del', start: rel(b2.text, 0, 0), end: rel(b2.text, 18, -1), by: bobId, at: Date.now() });
  });
  await wait(500);
  assert.match(a.text.toString(), /Suggested words\./);
  assert.deepEqual([...a.map.keys()].sort(), ['s1', 's2']);

  // Deleting text outside their own suggestion, or forging someone else's, is refused.
  b2.text.delete(0, 5);
  await wait(400);
  assert.match(a.text.toString(), /^% a new first line/, 'reviewers cannot delete text directly');
  b2.provider.destroy(); b2.doc.destroy();
  const b3 = open(bob, 'main.tex');
  await synced(b3.provider);
  b3.doc.transact(() => b3.map.set('s3', { id: 's3', kind: 'del', start: rel(b3.text, 0, 0), end: rel(b3.text, 3, -1), by: 'someone-else', at: Date.now() }));
  await wait(400);
  assert.ok(!a.map.has('s3'), 'suggestions must be in the reviewer’s own name');
  b3.provider.destroy(); b3.doc.destroy();
  // Withdrawing their own suggestion (removing the record and its inserted text) is fine.
  const b4 = open(bob, 'main.tex');
  await synced(b4.provider);
  const s1 = b4.text.toString().indexOf('Suggested words.\n');
  b4.doc.transact(() => { b4.text.delete(s1, 17); b4.map.delete('s1'); });
  await wait(400);
  assert.doesNotMatch(a.text.toString(), /Suggested words/);
  assert.ok(!a.map.has('s1'));

  for (const x of [a, b4]) { x.provider.destroy(); x.doc.destroy(); }
  threads = (await alice.call('GET', `/api/projects/${p}/comments`)).data.threads;
  assert.equal(threads.length, 1);
});

test('slides: frames map to PDF pages; one slide compiles on its own', { timeout: 120_000 }, async () => {
  const p = (await alice.call('POST', '/api/projects', { name: 'Talk', template: 'slides' })).data.project.id;
  assert.equal((await alice.call('POST', `/api/projects/${p}/compile`, {})).data.status, 'success');
  const map = (await alice.call('GET', `/api/projects/${p}/slides/map`)).data;
  assert.equal(map.beamer, true);
  // title, three points one by one, a pause, one slide, one slide
  assert.deepEqual(map.frames.map((f) => f.pages), [[1, 1], [2, 4], [5, 6], [7, 7], [8, 8]]);
  assert.equal(map.frames[1].title, 'The question');
  assert.match(map.frames[1].notes[0], /Speaker notes/);

  const one = await alice.call('POST', `/api/projects/${p}/slides/preview`, { index: 1 });
  assert.equal(one.status, 200);
  assert.equal(Buffer.from(one.data).subarray(0, 5).toString(), '%PDF-');
  const themed = await alice.call('POST', `/api/projects/${p}/slides/preview`, { index: 2, design: { theme: 'Warsaw', color: 'beaver', aspect: '43' } });
  assert.equal(themed.status, 200);
  assert.equal((await alice.call('POST', `/api/projects/${p}/slides/preview`, { index: 0, design: { theme: '../x' } })).status, 400);
  assert.equal((await alice.call('POST', `/api/projects/${p}/slides/preview`, { index: 99 })).status, 404);

  const themes = (await alice.call('GET', '/api/beamer/themes')).data;
  assert.ok(themes.themes.find((t) => t.name === 'Madrid').available);
  const sample = await alice.call('GET', '/api/beamer/sample?theme=Madrid&color=beaver');
  assert.equal(Buffer.from(sample.data).subarray(0, 5).toString(), '%PDF-');
  assert.equal((await alice.call('GET', '/api/beamer/sample?theme=Nope&color=default')).status, 400);

  // a paper is not a presentation
  const paper = (await alice.call('POST', '/api/projects', { name: 'Paper', template: 'blank' })).data.project.id;
  await alice.call('POST', `/api/projects/${paper}/compile`, {});
  assert.equal((await alice.call('GET', `/api/projects/${paper}/slides/map`)).data.beamer, false);
});
