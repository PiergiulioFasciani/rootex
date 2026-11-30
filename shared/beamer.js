// Reading and editing Beamer presentations as plain text. Used by the slides studio in the
// browser and by the server (to map frames to PDF pages and to compile single frames).
//
// Everything here works on offsets into the source and returns text changes
// ({ from, to, insert }), so code RooTeX doesn't understand is never touched.

/** The source with comments (and verbatim-like environments) blanked out, offsets kept. */
export function maskComments(text) {
  const out = text.split('');
  let i = 0;
  while (i < text.length) {
    const c = text[i];
    if (c === '\\') { i += 2; continue; }
    if (c === '%') {
      while (i < text.length && text[i] !== '\n') out[i++] = ' ';
      continue;
    }
    i++;
  }
  let masked = out.join('');
  // Blank the inside of verbatim environments so their contents are never parsed as LaTeX.
  masked = masked.replace(/(\\begin\{(verbatim\*?|lstlisting|minted|Verbatim)\})([\s\S]*?)(\\end\{\2\})/g,
    (_m, a, _n, body, b) => a + body.replace(/[^\n]/g, ' ') + b);
  return masked;
}

const lineAt = (text, pos) => {
  let n = 1;
  for (let i = text.indexOf('\n'); i !== -1 && i < pos; i = text.indexOf('\n', i + 1)) n++;
  return n;
};

/** Index just after the group that opens at `pos` ('{' or '['), or -1. */
export function matchGroup(text, pos) {
  const open = text[pos];
  const close = { '{': '}', '[': ']', '<': '>' }[open];
  if (!close) return -1;
  let depth = 0;
  for (let i = pos; i < text.length; i++) {
    const c = text[i];
    if (c === '\\') { i++; continue; }
    if (open === '[' && c === '{') { const j = matchGroup(text, i); if (j < 0) return -1; i = j - 1; continue; }
    if (c === open) depth++;
    else if (c === close && --depth === 0) return i + 1;
  }
  return -1;
}

/** Skip spaces and at most one newline (as TeX does when looking for an argument). */
function skipArgSpace(text, i) {
  let nl = 0;
  while (i < text.length && /[ \t\n\r]/.test(text[i])) {
    if (text[i] === '\n' && ++nl > 1) break;
    i++;
  }
  return i;
}

const clean = (s) => s.replace(/\s+/g, ' ').trim();
/** A readable version of a bit of LaTeX (for titles in the slide sorter). */
export function plain(tex) {
  return clean(tex
    .replace(/\\(?:begin|end)\s*\{[^}]*\}(?:\s*\[[^\]]*\])?/g, ' ')
    .replace(/<[^<>]*>/g, '')
    .replace(/\\(?:textbf|textit|emph|textsc|texttt|underline|alert|structure|mathrm|text)\s*(?:<[^>]*>)?\{([^{}]*)\}/g, '$1')
    .replace(/\\(?:\\|newline|linebreak)(?:\[[^\]]*\])?/g, ' ')
    .replace(/\\insert\w+/g, '…')
    .replace(/\\([&%$#_])/g, '$1')
    .replace(/\$([^$]*)\$/g, '$1')
    .replace(/\\[a-zA-Z@]+\*?/g, '')
    .replace(/[{}~]/g, (c) => (c === '~' ? ' ' : '')));
}

/** The document class, themes and aspect ratio. */
export function readDesign(text) {
  const m = maskComments(text);
  const dc = /\\documentclass\s*(\[[^\]]*\])?\s*\{([^}]*)\}/.exec(m);
  const design = { isBeamer: !!dc && dc[2].trim() === 'beamer', docclass: null, aspect: '43', theme: null, color: null, font: null, inner: null, outer: null };
  if (dc) {
    const optStart = dc[1] ? dc.index + dc[0].indexOf('[') : -1;
    design.docclass = { from: dc.index, to: dc.index + dc[0].length, optFrom: optStart, optTo: optStart < 0 ? -1 : optStart + dc[1].length, options: dc[1] ? dc[1].slice(1, -1).split(',').map((s) => s.trim()).filter(Boolean) : [] };
    const ar = design.docclass.options.find((o) => /^aspectratio\s*=/.test(o));
    if (ar) design.aspect = ar.split('=')[1].trim();
  }
  const kinds = { theme: 'usetheme', color: 'usecolortheme', font: 'usefonttheme', inner: 'useinnertheme', outer: 'useoutertheme' };
  for (const [k, cmd] of Object.entries(kinds)) {
    const re = new RegExp(`\\\\${cmd}\\s*(\\[[^\\]]*\\])?\\s*\\{([^}]*)\\}`, 'g');
    let r;
    while ((r = re.exec(m))) {
      if (beginDocument(m) >= 0 && r.index > beginDocument(m)) break;
      design[k] = { name: r[2].trim(), from: r.index, to: r.index + r[0].length, options: r[1] ? r[1].slice(1, -1) : '' };
    }
  }
  return design;
}

export function beginDocument(masked) {
  const r = /\\begin\s*\{document\}/.exec(masked);
  return r ? r.index : -1;
}

/**
 * Parse the frames and sections of a Beamer document.
 * Returns { isBeamer, preambleEnd, bodyStart, bodyEnd, items: [...] } where items are, in order:
 *   { type: 'section' | 'subsection', title, from, to, line }
 *   { type: 'frame', index, from, to, blockFrom, title, titleRange, subtitle, options, labels,
 *     bodyFrom, bodyTo, line, endLine, notes, animations, isTitle, isToc, oldSyntax }
 * blockFrom..to is what moves with the frame: the frame plus comment lines directly above it.
 */
export function parseDeck(text) {
  const m = maskComments(text);
  const design = readDesign(text);
  const begin = beginDocument(m);
  const bodyStart = begin < 0 ? 0 : begin + m.slice(begin).indexOf('}') + 1;
  const endDoc = m.lastIndexOf('\\end{document}');
  const bodyEnd = endDoc < 0 ? text.length : endDoc;
  const items = [];
  const re = /\\begin\s*\{frame\}|\\frame\s*(?=[{[<])|\\(sub)?section\*?\s*(?=[[{])|\\againframe\b/g;
  re.lastIndex = bodyStart;
  let r;
  let index = 0;
  while ((r = re.exec(m)) && r.index < bodyEnd) {
    const start = r.index;
    if (r[0].startsWith('\\againframe')) continue;
    if (r[0].includes('section')) {
      let i = start + r[0].length;
      if (m[i] === '[') i = matchGroup(m, i);
      if (i < 0 || m[i] !== '{') continue;
      const end = matchGroup(m, i);
      if (end < 0) continue;
      items.push({ type: r[1] ? 'subsection' : 'section', title: plain(text.slice(i + 1, end - 1)), from: start, to: end, line: lineAt(text, start) });
      re.lastIndex = end;
      continue;
    }
    const frame = r[0].startsWith('\\begin') ? readFrameEnv(text, m, start, r[0].length) : readOldFrame(text, m, start, r[0].length);
    if (!frame) continue;
    frame.index = index++;
    frame.blockFrom = blockStart(text, start);
    frame.line = lineAt(text, start);
    frame.endLine = lineAt(text, frame.to);
    // \note{...} right after a frame belongs to it
    const after = /^\s*\\note\s*(\[[^\]]*\])?\s*\{/.exec(m.slice(frame.to));
    if (after) {
      const b = frame.to + after[0].length - 1;
      const e = matchGroup(m, b);
      if (e > 0) frame.notes.push(clean(text.slice(b + 1, e - 1)));
    }
    items.push(frame);
    re.lastIndex = frame.to;
  }
  return { isBeamer: design.isBeamer, design, preambleEnd: begin < 0 ? 0 : begin, bodyStart, bodyEnd, items, frames: items.filter((x) => x.type === 'frame') };
}

function blockStart(text, start) {
  // Include whole comment lines immediately above the frame (they describe it).
  let ls = text.lastIndexOf('\n', start - 1) + 1;
  if (text.slice(ls, start).trim()) return start;
  let from = ls;
  while (from > 0) {
    const prevStart = text.lastIndexOf('\n', from - 2) + 1;
    const line = text.slice(prevStart, from - 1);
    if (!/^\s*%/.test(line)) break;
    from = prevStart;
  }
  return from;
}

function readFrameEnv(text, m, start, len) {
  // find the matching \end{frame}, counting nested \begin{frame} (rare, but possible in \newenvironment tricks)
  const endRe = /\\(begin|end)\s*\{frame\}/g;
  endRe.lastIndex = start + len;
  let depth = 1;
  let e;
  while ((e = endRe.exec(m))) {
    if (e[1] === 'begin') depth++;
    else if (--depth === 0) break;
  }
  if (!e) return null;
  const endFrom = e.index;
  const to = e.index + e[0].length;
  const f = { type: 'frame', from: start, to, endFrom, overlay: null, options: [], optionsRange: null, title: '', titleRange: null, subtitle: '', subtitleRange: null, notes: [], oldSyntax: false };
  let i = start + len;
  let j = skipArgSpace(m, i);
  if (m[j] === '<') { const k = matchGroup(m, j); if (k > 0) { f.overlay = text.slice(j + 1, k - 1); i = k; j = skipArgSpace(m, i); } }
  if (m[j] === '[') { const k = matchGroup(m, j); if (k > 0) { f.optionsRange = { from: j, to: k }; f.options = text.slice(j + 1, k - 1).split(',').map((s) => s.trim()).filter(Boolean); i = k; j = skipArgSpace(m, i); } }
  if (m[j] === '{') { const k = matchGroup(m, j); if (k > 0 && k <= endFrom) { f.titleRange = { from: j + 1, to: k - 1 }; f.title = text.slice(j + 1, k - 1); i = k; j = skipArgSpace(m, i); } }
  if (f.titleRange && m[j] === '{') { const k = matchGroup(m, j); if (k > 0 && k <= endFrom) { f.subtitleRange = { from: j + 1, to: k - 1 }; f.subtitle = text.slice(j + 1, k - 1); i = k; } }
  f.bodyFrom = i;
  f.bodyTo = endFrom;
  finishFrame(text, m, f);
  return f;
}

function readOldFrame(text, m, start, len) {
  let i = start + len;
  let overlay = null;
  if (m[i] === '<') { const k = matchGroup(m, i); if (k < 0) return null; overlay = text.slice(i + 1, k - 1); i = k; }
  let options = [];
  if (m[i] === '[') { const k = matchGroup(m, i); if (k < 0) return null; options = text.slice(i + 1, k - 1).split(',').map((s) => s.trim()).filter(Boolean); i = k; }
  i = skipArgSpace(m, i);
  if (m[i] !== '{') return null;
  const k = matchGroup(m, i);
  if (k < 0) return null;
  const f = { type: 'frame', from: start, to: k, endFrom: k - 1, overlay, options, optionsRange: null, title: '', titleRange: null, subtitle: '', subtitleRange: null, notes: [], oldSyntax: true, bodyFrom: i + 1, bodyTo: k - 1 };
  finishFrame(text, m, f);
  return f;
}

function finishFrame(text, m, f) {
  const body = m.slice(f.bodyFrom, f.bodyTo);
  // \frametitle / \framesubtitle in the body
  if (!f.titleRange) {
    const t = /\\frametitle\s*(?:<[^>]*>)?\s*(\[[^\]]*\])?\s*\{/.exec(body);
    if (t) {
      const b = f.bodyFrom + t.index + t[0].length - 1;
      const e = matchGroup(m, b);
      if (e > 0) { f.titleRange = { from: b + 1, to: e - 1 }; f.title = text.slice(b + 1, e - 1); }
    }
  }
  if (!f.subtitleRange) {
    const t = /\\framesubtitle\s*(?:<[^>]*>)?\s*\{/.exec(body);
    if (t) {
      const b = f.bodyFrom + t.index + t[0].length - 1;
      const e = matchGroup(m, b);
      if (e > 0) { f.subtitleRange = { from: b + 1, to: e - 1 }; f.subtitle = text.slice(b + 1, e - 1); }
    }
  }
  f.titleText = plain(f.title);
  f.isTitle = /\\(titlepage|maketitle)\b/.test(body);
  f.isToc = /\\tableofcontents\b/.test(body);
  f.labels = f.options.filter((o) => /^label\s*=/.test(o)).map((o) => o.split('=')[1].trim());
  const noteRe = /\\note\s*(?:<[^>]*>)?\s*(\[[^\]]*\])?\s*\{/g;
  let n;
  while ((n = noteRe.exec(body))) {
    const b = f.bodyFrom + n.index + n[0].length - 1;
    const e = matchGroup(m, b);
    if (e > 0) f.notes.push(clean(text.slice(b + 1, e - 1)));
  }
  f.animations = findAnimations(text, m, f.bodyFrom, f.bodyTo);
  f.summary = summarize(text.slice(f.bodyFrom, f.bodyTo));
}

/** A short description of what's on a slide, for slides without a title. */
function summarize(body) {
  const items = (body.match(/\\item\b/g) || []).length;
  const bits = [];
  if (/\\titlepage|\\maketitle/.test(body)) bits.push('Title page');
  if (/\\tableofcontents/.test(body)) bits.push('Contents');
  if (/\\includegraphics/.test(body)) bits.push('Image');
  if (/\\begin\{(tabular|table)/.test(body)) bits.push('Table');
  if (/\\begin\{(equation|align|gather)|\\\[/.test(body)) bits.push('Equation');
  if (items) bits.push(`${items} point${items === 1 ? '' : 's'}`);
  if (!bits.length) {
    const t = plain(body.replace(/\\note\s*\{[^}]*\}/g, '')).slice(0, 60);
    if (t) bits.push(t);
  }
  return bits.join(' · ');
}

// ------------------------------------------------------------------ animations (overlays)

const OVERLAY_CMDS = 'only|uncover|visible|invisible|alt|temporal|onslide|item|alert|textbf|textit|textcolor|color|structure|includegraphics|action|emph|underline|hspace|vspace|bibitem';
const OVERLAY_ENVS = 'onlyenv|uncoverenv|visibleenv|invisibleenv|altenv|alertenv|block|alertblock|exampleblock|theorem|definition|lemma|proof|corollary|example|itemize|enumerate|description|column|actionenv|overprint';

/**
 * Overlay specifications in a frame body:
 *   { kind: 'pause' | 'cmd' | 'env' | 'list', name, spec, from, to (the whole "<spec>" or "\pause"),
 *     specFrom, specTo (inside the angle brackets), preview }
 */
export function findAnimations(text, m, from, to) {
  const out = [];
  const body = m.slice(from, to);
  const add = (a) => {
    let rest = text.slice(a.to, Math.min(to, a.to + 200));
    if (a.kind === 'list') rest = rest.replace(/^[\s\S]*?\\item\b/, '');
    out.push({ ...a, preview: plain(rest.split(/\\item\b|\\end\s*\{|\n\s*\n/)[0]).slice(0, 60) });
  };
  let r;
  const pauseRe = /\\pause\b(\[\d+\])?/g;
  while ((r = pauseRe.exec(body))) add({ kind: 'pause', name: 'pause', spec: r[1] ? r[1].slice(1, -1) : '', from: from + r.index, to: from + r.index + r[0].length });
  const cmdRe = new RegExp(`\\\\(${OVERLAY_CMDS})\\*?\\s*<([^<>]*)>`, 'g');
  while ((r = cmdRe.exec(body))) {
    const lt = from + r.index + r[0].lastIndexOf('<');
    add({ kind: 'cmd', name: r[1], spec: r[2], from: lt, to: from + r.index + r[0].length, specFrom: lt + 1, specTo: from + r.index + r[0].length - 1, cmdFrom: from + r.index });
  }
  const envRe = new RegExp(`\\\\begin\\s*\\{(${OVERLAY_ENVS})\\}(\\s*\\{[^{}]*\\})?\\s*<([^<>]*)>`, 'g');
  while ((r = envRe.exec(body))) {
    const lt = from + r.index + r[0].lastIndexOf('<');
    add({ kind: 'env', name: r[1], spec: r[3], from: lt, to: from + r.index + r[0].length, specFrom: lt + 1, specTo: from + r.index + r[0].length - 1, cmdFrom: from + r.index });
  }
  const listRe = /\\begin\s*\{(itemize|enumerate|description)\}\s*\[\s*<([^<>]*)>\s*\]/g;
  while ((r = listRe.exec(body))) {
    const lb = from + r.index + r[0].indexOf('[', r[0].indexOf('}'));
    add({ kind: 'list', name: r[1], spec: r[2], from: lb, to: from + r.index + r[0].length, specFrom: from + r.index + r[0].indexOf('<') + 1, specTo: from + r.index + r[0].lastIndexOf('>'), cmdFrom: from + r.index });
  }
  return out.sort((a, b) => a.from - b.from);
}

const WHAT = {
  only: 'Shown only', uncover: 'Appears', visible: 'Appears', invisible: 'Hidden', alt: 'Swaps', temporal: 'Changes',
  onslide: 'Everything after', item: 'Point', alert: 'Highlighted', textbf: 'Bold', textit: 'Italic', textcolor: 'Coloured',
  color: 'Colour changes', structure: 'Highlighted', includegraphics: 'Image', action: 'Action', emph: 'Emphasised', underline: 'Underlined',
  block: 'Block', alertblock: 'Block', exampleblock: 'Block', column: 'Column', itemize: 'List', enumerate: 'List', description: 'List',
};

/** "Appears on click 2"-style wording for an overlay specification. */
export function describeSpec(spec) {
  const s = spec.replace(/\s+/g, '').replace(/\|.*$/, '');
  if (!s) return 'on the next click';
  if (/^\+-?$/.test(s) || s === '+(1)-' || s === '.-') return 'one by one, a click each';
  const parts = s.split(',');
  const one = (p) => {
    let mm;
    if ((mm = /^(\d+)-$/.exec(p))) return Number(mm[1]) <= 1 ? 'from the start' : `from click ${Number(mm[1]) - 1}`;
    if ((mm = /^(\d+)$/.exec(p))) return Number(mm[1]) <= 1 ? 'only before the first click' : `only at click ${Number(mm[1]) - 1}`;
    if ((mm = /^(\d+)-(\d+)$/.exec(p))) return `from ${Number(mm[1]) <= 1 ? 'the start' : `click ${Number(mm[1]) - 1}`} to click ${Number(mm[2]) - 1}`;
    if ((mm = /^-(\d+)$/.exec(p))) return `until click ${Number(mm[1]) - 1}`;
    return `on slides ${p}`;
  };
  return parts.map(one).join(', ');
}

export function describeAnimation(a) {
  if (a.kind === 'pause') return { what: 'Pause', when: a.spec ? `everything after it appears from click ${Number(a.spec) - 1}` : 'everything after it appears on the next click' };
  if (a.kind === 'list') return { what: a.name === 'enumerate' ? 'Numbered list' : 'List', when: `points appear ${describeSpec(a.spec) === 'one by one, a click each' ? 'one by one, a click each' : describeSpec(a.spec)}` };
  if (a.name === 'item') return { what: 'Point', when: `appears ${describeSpec(a.spec)}` };
  return { what: WHAT[a.name] || a.name, when: describeSpec(a.spec) };
}

/** The click (0 = before any click) at which an overlay spec makes something appear, if simple. */
export function specClick(spec) {
  const mm = /^\s*(\d+)\s*-?\s*$/.exec(spec);
  return mm ? Number(mm[1]) - 1 : null;
}

// ------------------------------------------------------------------ edits

/**
 * Text changes that move frame `index` to `target`: { before: frameIndex } | { end: true } |
 * { section: sectionItem } (to the top of that section). Returns null if nothing would change.
 */
export function moveFrame(text, deck, index, target) {
  const f = deck.frames[index];
  if (!f) return null;
  const block = takeBlock(text, f);
  let at;
  if (target.section) at = Math.min(text.length, lineEnd(text, target.section.to) + 1);
  else if (target.end) at = takeBlock(text, deck.frames[deck.frames.length - 1]).to;
  else if (deck.frames[target.before]) at = text.lastIndexOf('\n', deck.frames[target.before].blockFrom - 1) + 1;
  else return null;
  if (at >= block.from && at <= block.to) return null;
  let insert = block.text;
  if (at > 0 && text[at - 1] !== '\n') insert = `\n${insert}`;
  return [{ from: block.from, to: block.to, insert: '' }, { from: at, to: at, insert }].sort((x, y) => x.from - y.from);
}

const lineEnd = (text, pos) => { const i = text.indexOf('\n', pos); return i < 0 ? text.length : i; };

/** The frame with its comment lines and the rest of its last line (plus one blank line) — what moves with it. */
function takeBlock(text, f) {
  let to = f.to;
  // trailing \note{} that belongs to the frame
  const after = /^\s*\\note\s*(\[[^\]]*\])?\s*\{/.exec(text.slice(to));
  if (after) { const e = matchGroup(text, to + after[0].length - 1); if (e > 0) to = e; }
  const nl = text.indexOf('\n', to);
  to = nl < 0 ? text.length : nl + 1;
  // swallow one following blank line, so blank-line spacing between frames is kept
  const m = /^[ \t]*\n/.exec(text.slice(to));
  if (m) to += m[0].length;
  const from = text.lastIndexOf('\n', f.blockFrom - 1) + 1;
  const textBlock = text.slice(from, to);
  return { from, to, text: /\n\s*\n$/.test(textBlock) ? textBlock : `${textBlock.replace(/\n?$/, '\n')}\n` };
}

export function duplicateFrame(text, deck, index) {
  const f = deck.frames[index];
  const block = takeBlock(text, f);
  return [{ from: block.to, to: block.to, insert: block.text }];
}

export function deleteFrame(text, deck, index) {
  const block = takeBlock(text, deck.frames[index]);
  return [{ from: block.from, to: block.to, insert: '' }];
}

/** Set a frame's title (as an argument of \begin{frame} or \frametitle). */
export function setFrameTitle(text, frame, title) {
  if (frame.titleRange) return [{ ...frame.titleRange, insert: title }];
  if (frame.oldSyntax) return [{ from: frame.bodyFrom, to: frame.bodyFrom, insert: `\\frametitle{${title}}` }];
  const at = frame.optionsRange ? frame.optionsRange.to : frame.from + text.slice(frame.from).indexOf('}') + 1;
  return [{ from: at, to: at, insert: `{${title}}` }];
}

/** Set (value: string) or remove (value: null) one design command. */
export function setDesign(text, kind, value) {
  const d = readDesign(text);
  if (kind === 'aspect') {
    const dc = d.docclass;
    if (!dc) return [];
    const opts = dc.options.filter((o) => !/^aspectratio\s*=/.test(o));
    if (value && value !== '43') opts.push(`aspectratio=${value}`);
    const optText = opts.length ? `[${opts.join(',')}]` : '';
    if (dc.optFrom >= 0) return [{ from: dc.optFrom, to: dc.optTo, insert: optText }];
    const at = dc.from + text.slice(dc.from).indexOf('{');
    return [{ from: at, to: at, insert: optText }];
  }
  const cmd = { theme: 'usetheme', color: 'usecolortheme', font: 'usefonttheme', inner: 'useinnertheme', outer: 'useoutertheme' }[kind];
  const cur = d[kind];
  const isDefault = !value || value === 'default';
  if (cur) {
    if (isDefault) { // remove the whole line if it holds only this command
      const ls = text.lastIndexOf('\n', cur.from - 1) + 1;
      const le = lineEnd(text, cur.to);
      if (!text.slice(ls, cur.from).trim() && !text.slice(cur.to, le).trim()) return [{ from: ls, to: Math.min(text.length, le + 1), insert: '' }];
      return [{ from: cur.from, to: cur.to, insert: '' }];
    }
    return [{ from: cur.from, to: cur.to, insert: `\\${cmd}{${value}}` }];
  }
  if (isDefault) return [];
  // insert after the last design command, or after \documentclass
  const anchors = ['theme', 'color', 'font', 'inner', 'outer'].map((k) => d[k]).filter(Boolean).map((x) => x.to);
  const after = anchors.length ? Math.max(...anchors) : d.docclass ? d.docclass.to : 0;
  const at = lineEnd(text, after);
  return [{ from: at, to: at, insert: `\n\\${cmd}{${value}}` }];
}

// ------------------------------------------------------------------ layouts

export const LAYOUTS = [
  { id: 'title', label: 'Title slide', build: () => '\\begin{frame}\n  \\titlepage\n\\end{frame}' },
  { id: 'section', label: 'Section header', build: ({ title }) => `\\section{${title || 'New section'}}\n\n\\begin{frame}\n  \\sectionpage\n\\end{frame}` },
  { id: 'bullets', label: 'Title and points', build: ({ title }) => `\\begin{frame}{${title || 'Title'}}\n  \\begin{itemize}\n    \\item First point\n    \\item Second point\n    \\item Third point\n  \\end{itemize}\n\\end{frame}` },
  { id: 'columns', label: 'Two columns', build: ({ title }) => `\\begin{frame}{${title || 'Title'}}\n  \\begin{columns}[T]\n    \\begin{column}{0.48\\textwidth}\n      \\begin{itemize}\n        \\item Left point\n        \\item Another point\n      \\end{itemize}\n    \\end{column}\n    \\begin{column}{0.48\\textwidth}\n      \\begin{itemize}\n        \\item Right point\n        \\item Another point\n      \\end{itemize}\n    \\end{column}\n  \\end{columns}\n\\end{frame}` },
  { id: 'image-text', label: 'Image and text', build: ({ title, image }) => `\\begin{frame}{${title || 'Title'}}\n  \\begin{columns}[c]\n    \\begin{column}{0.5\\textwidth}\n      \\centering\n      \\includegraphics[width=\\linewidth,height=0.7\\textheight,keepaspectratio]{${image || 'example-image'}}\n    \\end{column}\n    \\begin{column}{0.46\\textwidth}\n      \\begin{itemize}\n        \\item What the picture shows\n        \\item Why it matters\n      \\end{itemize}\n    \\end{column}\n  \\end{columns}\n\\end{frame}` },
  { id: 'image', label: 'Full image', build: ({ title, image }) => `\\begin{frame}${title ? `{${title}}` : '[plain]'}\n  \\centering\n  \\includegraphics[width=\\linewidth,height=${title ? '0.8' : '0.95'}\\textheight,keepaspectratio]{${image || 'example-image'}}\n\\end{frame}` },
  { id: 'table', label: 'Table', build: ({ title }) => `\\begin{frame}{${title || 'Title'}}\n  \\centering\n  \\begin{tabular}{lcc}\n    \\hline\n    & Before & After \\\\\n    \\hline\n    Group A & 1.0 & 1.4 \\\\\n    Group B & 0.8 & 1.1 \\\\\n    \\hline\n  \\end{tabular}\n\\end{frame}` },
  { id: 'equation', label: 'Equation', build: ({ title }) => `\\begin{frame}{${title || 'Title'}}\n  \\begin{equation*}\n    y_{it} = \\alpha_i + \\beta x_{it} + \\varepsilon_{it}\n  \\end{equation*}\n  \\begin{itemize}\n    \\item What each term means\n  \\end{itemize}\n\\end{frame}` },
  { id: 'quote', label: 'Quote', build: () => '\\begin{frame}\n  \\begin{quote}\n    \\Large ``The quotation goes here.\'\'\n  \\end{quote}\n  \\hfill--- Author\n\\end{frame}' },
  { id: 'blank', label: 'Blank', build: ({ title }) => `\\begin{frame}${title ? `{${title}}` : ''}\n  \n\\end{frame}` },
];

/** Insert a new frame (from a layout) after frame `index` (or at the end of the body when index is null). */
export function insertFrame(text, deck, index, frameText) {
  let at;
  if (index !== null && deck.frames[index]) {
    const f = deck.frames[index];
    let to = f.to;
    const after = /^\s*\\note\s*(\[[^\]]*\])?\s*\{/.exec(text.slice(to));
    if (after) { const e = matchGroup(text, to + after[0].length - 1); if (e > 0) to = e; }
    at = lineEnd(text, to);
  } else {
    at = deck.bodyEnd;
    while (at > deck.bodyStart && /\s/.test(text[at - 1])) at--;
  }
  const insert = `\n\n${frameText}`;
  return { changes: [{ from: at, to: at, insert }], cursor: at + insert.length - frameText.length + frameText.indexOf('\n') + 1 };
}

// ------------------------------------------------------------------ one frame on its own

/** A document with the preamble and one frame (and the section it is in), for a quick preview. */
export function singleFrameDocument(text, deck, index, { design = {} } = {}) {
  const f = deck.frames[index];
  if (!f) return null;
  let preamble = text.slice(0, deck.bodyStart);
  for (const [kind, value] of Object.entries(design)) {
    if (value === undefined) continue;
    const changes = setDesign(preamble, kind, value);
    for (const c of [...changes].sort((a, b) => b.from - a.from)) preamble = preamble.slice(0, c.from) + c.insert + preamble.slice(c.to);
  }
  // keep the section and subsection the frame is in, so headlines and \insertsection work
  let sec = '';
  let sub = '';
  for (const it of deck.items) {
    if (it.from >= f.from) break;
    if (it.type === 'section') { sec = text.slice(it.from, it.to); sub = ''; }
    if (it.type === 'subsection') sub = text.slice(it.from, it.to);
  }
  const silence = '\\makeatletter\\def\\beamer@writeslidentry{}\\makeatother\n'; // no navigation entries
  return `${preamble}\n${silence}${sec || sub ? `{\\AtBeginSection{}\\AtBeginSubsection{}${sec}${sub}}\n` : ''}${text.slice(f.from, f.to)}\n\\end{document}\n`;
}

// ------------------------------------------------------------------ themes

export const THEMES = ['default', 'metropolis', 'Madrid', 'Warsaw', 'Berlin', 'CambridgeUS', 'Copenhagen', 'Boadilla', 'AnnArbor', 'Antibes', 'Bergen', 'Berkeley', 'Darmstadt', 'Dresden', 'Frankfurt', 'Goettingen', 'Hannover', 'Ilmenau', 'JuanLesPins', 'Luebeck', 'Malmoe', 'Marburg', 'Montpellier', 'PaloAlto', 'Pittsburgh', 'Rochester', 'Singapore', 'Szeged'];
export const COLOR_THEMES = ['default', 'beaver', 'crane', 'dolphin', 'dove', 'albatross', 'beetle', 'fly', 'lily', 'orchid', 'rose', 'seagull', 'seahorse', 'spruce', 'whale', 'wolverine', 'monarca'];
export const FONT_THEMES = [
  ['default', 'Sans-serif (Beamer default)'], ['serif', 'Serif'], ['structurebold', 'Bold titles'],
  ['structuresmallcapsserif', 'Small-caps titles'], ['professionalfonts', 'Use my document fonts for maths'],
];
export const ASPECTS = [['169', '16:9 (widescreen)'], ['1610', '16:10'], ['43', '4:3 (classic)'], ['32', '3:2'], ['54', '5:4'], ['149', '14:9'], ['141', '1.41:1 (A4 shape)']];

/** A short fingerprint of a frame's source, to recognise it after other frames move. */
export function frameKey(text, frame) {
  const s = text.slice(frame.from, frame.to).replace(/\s+/g, ' ');
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 0x01000193); }
  return (h >>> 0).toString(36);
}

/** The frame containing a position (or the nearest one before it). */
export function frameAt(deck, pos) {
  let best = null;
  for (const f of deck.frames) {
    if (f.blockFrom <= pos) best = f;
    if (f.blockFrom > pos) break;
  }
  return best && pos <= best.to + 1 ? best : (best || deck.frames[0] || null);
}
