// Runs project searches off the main thread, so a slow regular expression can't freeze the server.
import { parentPort, workerData } from 'node:worker_threads';

const MAX_MATCHES = 2000;

export function buildRegex({ q, matchCase, wholeWord, regex }) {
  let src = regex ? q : q.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  if (wholeWord) src = `(?<![\\p{L}\\p{N}_])(?:${src})(?![\\p{L}\\p{N}_])`;
  return new RegExp(src, `gmu${matchCase ? '' : 'i'}`);
}

function run({ files, query, replacement, occurrence }) {
  const re = buildRegex(query);
  if (re.test('')) throw new Error('The search matches empty text. Refine it.');
  const out = { matches: [], truncated: false, files: [], replaced: {} };
  for (const { path, text } of files) {
    if (occurrence && occurrence.path !== path) continue;
    let count = 0;
    let lineNo = 1;
    let lineStart = 0;
    let scanned = 0;
    re.lastIndex = 0;
    for (let m = re.exec(text); m; m = re.exec(text)) {
      if (m[0] === '') { re.lastIndex++; continue; }
      count++;
      if (replacement === undefined && out.matches.length < MAX_MATCHES) {
        // Count lines incrementally up to the match.
        for (let k = scanned; k < m.index; k++) if (text.charCodeAt(k) === 10) { lineNo++; lineStart = k + 1; }
        scanned = m.index;
        const lineEnd = text.indexOf('\n', m.index);
        const line = text.slice(lineStart, lineEnd < 0 ? text.length : lineEnd);
        const col = m.index - lineStart;
        const end = Math.min(line.length, col + m[0].length);
        out.matches.push({
          path, offset: m.index, length: m[0].length, line: lineNo, col,
          before: line.slice(Math.max(0, col - 60), col), match: line.slice(col, end), after: line.slice(end, end + 80),
        });
      } else if (replacement === undefined) out.truncated = true;
    }
    if (count) out.files.push({ path, count });
    if (replacement !== undefined && count) {
      if (occurrence) {
        const sticky = new RegExp(re.source, re.flags.replace('g', 'y'));
        sticky.lastIndex = occurrence.offset;
        const m = sticky.exec(text);
        if (!m || m[0].length !== occurrence.length) throw new Error('The text changed since the search. Search again.');
        const rep = m[0].replace(new RegExp(re.source, re.flags.replace('g', '')), replacement);
        out.replaced[path] = { text: text.slice(0, m.index) + rep + text.slice(m.index + m[0].length), count: 1 };
      } else {
        out.replaced[path] = { text: text.replace(re, replacement), count };
      }
    }
  }
  return out;
}

if (parentPort) {
  try { parentPort.postMessage({ ok: true, result: run(workerData) }); } catch (err) { parentPort.postMessage({ ok: false, error: err.message }); }
}
