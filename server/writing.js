// Writing tools: word count, spelling language and personal dictionaries, grammar checking.
import fs from 'node:fs';
import express from 'express';
import { db, getSetting, setSetting } from './db.js';
import { requireUser, requireAdmin } from './auth.js';
import { HttpError } from './util.js';
import { absFile, cleanPath, isTextPath } from './storage.js';
import { readText } from './collab.js';
import { analyse, renderCsv, DEFAULT_EXCLUDED, CAT_KEYS, KIND_KEYS, UNITS } from './wordcount.js';

// ------------------------------------------------------------------ languages

export const SPELL_LANGS = {
  'en-US': 'English (US)', 'en-GB': 'English (UK)', it: 'Italiano', fr: 'Français', de: 'Deutsch', es: 'Español',
};
const BABEL = {
  english: 'en-US', american: 'en-US', USenglish: 'en-US', usenglish: 'en-US', british: 'en-GB', UKenglish: 'en-GB',
  ukenglish: 'en-GB', italian: 'it', french: 'fr', francais: 'fr', german: 'de', ngerman: 'de', spanish: 'es',
};

/** Guess the document language from babel / polyglossia in the main file. */
export function detectLanguage(projectId, mainFile) {
  let text = '';
  try { text = readText(projectId, mainFile); } catch { return null; }
  const pre = text.split('\\begin{document}')[0].replace(/(^|[^\\])%.*$/gm, '$1');
  const poly = pre.match(/\\setmainlanguage(?:\[[^\]]*\])?\{(\w+)\}/);
  if (poly && BABEL[poly[1]]) return BABEL[poly[1]];
  const babel = pre.match(/\\usepackage\[([^\]]*)\]\{babel\}/);
  if (babel) {
    const opts = babel[1].split(',').map((o) => o.trim()).filter((o) => !o.includes('='));
    const main = pre.match(/main=(\w+)/)?.[1] || opts[opts.length - 1]; // babel: the last option is the main language
    if (BABEL[main]) return BABEL[main];
  }
  return null;
}

// ------------------------------------------------------------------ word count

export function wcSettings(project) {
  let s = {};
  try { s = JSON.parse(project.wc_settings || '{}'); } catch { /* defaults */ }
  return {
    counted: Array.isArray(s.counted) ? s.counted.filter((c) => CAT_KEYS.includes(c) || KIND_KEYS.includes(c))
      : [...CAT_KEYS, ...KIND_KEYS].filter((c) => !DEFAULT_EXCLUDED.has(c)),
    unit: UNITS[s.unit] ? s.unit : 'words',
    limit: Number.isInteger(s.limit) && s.limit > 0 ? s.limit : null,
  };
}

export function cleanWcSettings(input) {
  const out = {};
  if (Array.isArray(input.counted)) out.counted = input.counted.filter((c) => CAT_KEYS.includes(c) || KIND_KEYS.includes(c));
  if (input.unit !== undefined) out.unit = UNITS[input.unit] ? input.unit : 'words';
  if (input.limit !== undefined) {
    const n = Number(input.limit);
    out.limit = Number.isInteger(n) && n > 0 && n < 10_000_000 ? n : null;
  }
  return out;
}

export function countProject(project, { counted, unit, audit = false }) {
  const excluded = new Set([...CAT_KEYS, ...KIND_KEYS].filter((c) => !counted.includes(c)));
  const readFile = (p) => {
    try {
      const rel = cleanPath(p);
      const abs = absFile(project.id, rel);
      if (!isTextPath(rel) || !fs.existsSync(abs) || !fs.statSync(abs).isFile()) return null;
      return readText(project.id, rel); // live text, including unsaved edits of open files
    } catch { return null; }
  };
  const fileInfo = (p) => {
    try { return { modified: new Date(fs.statSync(absFile(project.id, cleanPath(p))).mtimeMs).toISOString() }; } catch { return null; }
  };
  return analyse({ mainPath: project.main_file, readFile, excluded, unit, keepChunks: audit, fileInfo });
}

// ------------------------------------------------------------------ personal dictionary

export const meRouter = express.Router();
meRouter.use(requireUser);

meRouter.get('/words', (req, res) => {
  res.json({ words: db.prepare('SELECT word FROM user_words WHERE user_id = ? ORDER BY word').all(req.user.id).map((r) => r.word) });
});
meRouter.post('/words', (req, res) => {
  const word = String(req.body.word || '').trim().slice(0, 100);
  if (!word || /\s/.test(word)) throw new HttpError(400, 'Add one word at a time.');
  const count = db.prepare('SELECT COUNT(*) AS n FROM user_words WHERE user_id = ?').get(req.user.id).n;
  if (count >= 20000) throw new HttpError(400, 'Your dictionary is full (20,000 words).');
  db.prepare('INSERT OR IGNORE INTO user_words (user_id, word) VALUES (?, ?)').run(req.user.id, word);
  res.json({ ok: true });
});
meRouter.delete('/words/:word', (req, res) => {
  db.prepare('DELETE FROM user_words WHERE user_id = ? AND word = ?').run(req.user.id, req.params.word);
  res.json({ ok: true });
});

// ------------------------------------------------------------------ grammar (LanguageTool)

const PUBLIC_LT = 'https://api.languagetool.org';

/** Which LanguageTool server to use, if any. The admin setting wins; LANGUAGETOOL_URL is the default. */
export function grammarConfig() {
  const saved = getSetting('grammar', null);
  if (saved) {
    if (saved.mode === 'public') return { enabled: true, mode: 'public', url: PUBLIC_LT };
    if (saved.mode === 'custom' && saved.url) return { enabled: true, mode: 'custom', url: saved.url };
    return { enabled: false, mode: 'off', url: saved.url || '' };
  }
  if (process.env.LANGUAGETOOL_URL) return { enabled: true, mode: 'custom', url: process.env.LANGUAGETOOL_URL };
  return { enabled: false, mode: 'off', url: '' };
}

export const grammarAdminRouter = express.Router();
grammarAdminRouter.use(requireAdmin);
grammarAdminRouter.get('/', (_req, res) => res.json(grammarConfig()));
grammarAdminRouter.put('/', (req, res) => {
  const mode = ['off', 'public', 'custom'].includes(req.body.mode) ? req.body.mode : 'off';
  let url = String(req.body.url || '').trim().replace(/\/+$/, '').replace(/\/v2(\/check)?$/, '');
  if (mode === 'custom') {
    try { const u = new URL(url); if (!/^https?:$/.test(u.protocol)) throw new Error(); } catch { throw new HttpError(400, 'Enter the address of your LanguageTool server, e.g. http://localhost:8081'); }
  }
  setSetting('grammar', { mode, url });
  res.json(grammarConfig());
});
grammarAdminRouter.post('/test', async (req, res) => {
  const cfg = grammarConfig();
  if (!cfg.enabled) throw new HttpError(400, 'Grammar checking is off.');
  const r = await callLanguageTool(cfg.url, { text: 'This are a test.', language: 'en-US' });
  res.json({ ok: true, matches: r.matches.length });
});

const LT_LANG = { 'en-US': 'en-US', 'en-GB': 'en-GB', it: 'it-IT', fr: 'fr-FR', de: 'de-DE', es: 'es' };
const recent = new Map(); // userId -> timestamps (simple rate limit)

async function callLanguageTool(base, { text, data, language }) {
  const body = new URLSearchParams({ language: LT_LANG[language] || language || 'auto' });
  if (data) body.set('data', data); else body.set('text', text);
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 15000);
  let resp;
  try {
    resp = await fetch(`${base}/v2/check`, {
      method: 'POST', body, signal: ctrl.signal,
      headers: { 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/json' },
    });
  } catch (err) {
    throw new HttpError(502, `Could not reach the grammar server (${err.name === 'AbortError' ? 'timed out' : err.message}).`);
  } finally { clearTimeout(timer); }
  if (resp.status === 429) throw new HttpError(429, 'The grammar server is busy (rate limit). Try again in a minute.');
  if (!resp.ok) throw new HttpError(502, `The grammar server answered with an error (${resp.status}).`);
  return resp.json();
}

/** POST {data: <LanguageTool annotation JSON>, language}. Returns simplified matches. */
export async function checkGrammar(user, { data, language }) {
  const cfg = grammarConfig();
  if (!cfg.enabled) throw new HttpError(409, 'Grammar checking is not set up on this server.');
  if (typeof data !== 'string' || data.length > 60_000) throw new HttpError(400, 'Text too long to check at once.');
  const t = Date.now();
  const list = (recent.get(user.id) || []).filter((x) => t - x < 60_000);
  if (list.length >= (cfg.mode === 'public' ? 15 : 120)) throw new HttpError(429, 'Too many grammar checks in a minute. Wait a moment.');
  // The public service allows about 20 requests a minute per IP address, i.e. for this whole server.
  const all = (recent.get('*') || []).filter((x) => t - x < 60_000);
  if (cfg.mode === 'public' && all.length >= 18) throw new HttpError(429, 'The public grammar service is busy for this server. Try again in a minute.');
  if (cfg.mode === 'public' && data.length > 18_000) throw new HttpError(400, 'Paragraph too long for the public grammar service.');
  list.push(t);
  all.push(t);
  recent.set(user.id, list);
  recent.set('*', all);
  const r = await callLanguageTool(cfg.url, { data, language });
  return (r.matches || []).map((m) => ({
    offset: m.offset, length: m.length, message: m.message, shortMessage: m.shortMessage || '',
    replacements: (m.replacements || []).slice(0, 6).map((x) => x.value),
    rule: m.rule?.id || '', category: m.rule?.category?.name || '', issueType: m.rule?.issueType || '',
  }));
}

export { renderCsv, SPELL_LANGS as LANGS };
