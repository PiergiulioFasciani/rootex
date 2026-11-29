// Project outline: the document's headings in reading order, following \input / \include
// from the main file, numbered the way LaTeX numbers them.
import fs from 'node:fs';
import { absFile, cleanPath } from './storage.js';
import { readText } from './collab.js';

const LEVELS = { part: 0, chapter: 1, section: 2, subsection: 3, subsubsection: 4, paragraph: 5 };
const HEADING = /\\(part|chapter|section|subsection|subsubsection|paragraph)(\*?)\s*(?:\[[^\]]*\])?\s*\{/g;
const INCLUDE = /\\(?:input|include|subfile)\s*\{([^}]+)\}/g;

function readGroup(s, i) {
  let depth = 0;
  for (let k = i; k < s.length; k++) {
    if (s[k] === '\\') { k++; continue; }
    if (s[k] === '{') depth++;
    else if (s[k] === '}' && --depth === 0) return s.slice(i + 1, k);
  }
  return s.slice(i + 1);
}

/** Turn a heading's LaTeX into readable text: drop formatting commands, keep their content. */
export function cleanTitle(t) {
  return t
    .replace(/\\(?:label|index)\{[^}]*\}/g, '')
    .replace(/\\(?:textbf|textit|emph|texttt|textsc|underline|mathrm|text)\{([^}]*)\}/g, '$1')
    .replace(/\\\\|~/g, ' ')
    .replace(/\\([&%$#_])/g, '$1')
    .replace(/\\[a-zA-Z]+\*?/g, '')
    .replace(/[{}]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function resolve(projectId, name, from) {
  const candidates = [name, `${name}.tex`];
  for (const c of candidates) {
    try {
      const rel = cleanPath(c);
      if (fs.existsSync(absFile(projectId, rel))) return rel;
    } catch { /* invalid path */ }
  }
  return null;
}

export function buildOutline(projectId, mainFile) {
  const entries = [];
  const seen = new Set();

  const walk = (file, depth, isMain) => {
    if (depth > 12 || seen.has(file)) return;
    seen.add(file);
    let text = readText(projectId, file);
    let offsetLines = 0;
    if (isMain) {
      const b = text.indexOf('\\begin{document}');
      if (b >= 0) { offsetLines = text.slice(0, b).split('\n').length - 1; text = text.slice(b); }
    }
    const lines = text.split('\n');
    lines.forEach((raw, i) => {
      const line = raw.replace(/(^|[^\\])%.*$/, '$1'); // ignore comments
      const events = [];
      for (const m of line.matchAll(HEADING)) events.push({ at: m.index, kind: 'h', m });
      for (const m of line.matchAll(INCLUDE)) events.push({ at: m.index, kind: 'i', m });
      if (/\\appendix\b/.test(line)) events.push({ at: line.indexOf('\\appendix'), kind: 'a' });
      events.sort((a, b) => a.at - b.at);
      for (const e of events) {
        const lineNo = offsetLines + i + 1;
        if (e.kind === 'h') {
          const titleRaw = readGroup(line, e.m.index + e.m[0].length - 1);
          entries.push({ type: 'heading', cmd: e.m[1], level: LEVELS[e.m[1]], starred: !!e.m[2], title: cleanTitle(titleRaw) || '(untitled)', file, line: lineNo });
        } else if (e.kind === 'i') {
          const target = resolve(projectId, e.m[1].trim());
          if (target) walk(target, depth + 1, false);
        } else {
          entries.push({ type: 'appendix', file, line: lineNo });
        }
      }
    });
  };
  walk(mainFile, 0, true);

  // Number like LaTeX: chapters (if any) then sections; starred headings are unnumbered.
  const hasChapters = entries.some((e) => e.cmd === 'chapter');
  const counters = [0, 0, 0, 0, 0, 0];
  let appendix = false;
  const out = [];
  for (const e of entries) {
    if (e.type === 'appendix') { appendix = true; counters.fill(0); continue; }
    let number = '';
    if (!e.starred && e.level >= 1 && e.level <= 4 && (hasChapters || e.level >= 2)) {
      counters[e.level] += 1;
      for (let k = e.level + 1; k < counters.length; k++) counters[k] = 0;
      const top = hasChapters ? 1 : 2;
      const parts = [];
      for (let k = top; k <= e.level; k++) parts.push(counters[k]);
      if (appendix && parts.length) parts[0] = String.fromCharCode(64 + parts[0]);
      number = parts.join('.');
    }
    out.push({ ...e, number, depth: e.level - (hasChapters ? 1 : 2) });
  }
  return out;
}
