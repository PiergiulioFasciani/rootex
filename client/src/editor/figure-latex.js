// Figures as data ↔ LaTeX. Pure functions (no DOM), shared by the image dialog and the tests.
//
// A figure:
// { layout: 'float' | 'inline' | 'wrap-left' | 'wrap-right',
//   placement: 'htbp' | 't' | 'b' | 'h' | 'H' | 'p',   // where a floating figure may go
//   star: false,                                        // figure* (spans both columns)
//   align: 'center' | 'left' | 'right',
//   caption, label, columns (for several images), panelLabels (a), (b)…,
//   images: [{ path, width, unit: '%' | 'cm', angle, flip, frame,
//              crop: { l, r, t, b } (fractions of the image), subcaption, sublabel, extra }],
//   extraLines: [] }                                    // code we don't understand, kept as is

export const defaultImage = (path = '') => ({ path, width: 80, unit: '%', angle: 0, flip: false, frame: false, crop: { l: 0, r: 0, t: 0, b: 0 }, subcaption: '', sublabel: '', extra: '' });
export const defaultFigure = () => ({ layout: 'float', placement: 'htbp', star: false, align: 'center', caption: '', label: '', columns: 2, panelLabels: true, images: [], extraLines: [] });

const num = (x, d = 3) => String(Math.round(x * 10 ** d) / 10 ** d).replace(/^0\./, '0.');
const hasCrop = (im) => ['l', 'r', 't', 'b'].some((k) => im.crop?.[k] > 0.0005);
const LENGTH_UNITS = ['cm', 'mm', 'in', 'pt', 'bp'];

export function slug(text) {
  return String(text).replace(/\\[a-zA-Z@]+/g, ' ').replace(/[{}$~^_]/g, ' ').toLowerCase().normalize('NFKD')
    .replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').split('-').slice(0, 4).join('-');
}
export const autoLabel = (fig) => `fig:${slug(fig.caption) || slug((fig.images[0]?.path || 'figure').replace(/^.*\//, '').replace(/\.[^.]+$/, '')) || 'figure'}`;

function widthOption(im, relTo = '\\linewidth') {
  if (im.width == null || im.width === '') return '';
  if (im.unit === '%') return im.width >= 99.95 ? `width=${relTo}` : `width=${num(im.width / 100, 3)}${relTo}`;
  return `width=${num(Number(im.width), 2)}${im.unit}`;
}

/** The \includegraphics (or \adjincludegraphics when cropped) for one image. */
export function imageCode(im, { relTo = '\\linewidth', fullWidth = false } = {}) {
  const opts = [];
  const crop = hasCrop(im);
  if (crop) opts.push(`trim={${num(im.crop.l)}\\width} {${num(im.crop.b)}\\height} {${num(im.crop.r)}\\width} {${num(im.crop.t)}\\height}`, 'clip');
  if (im.angle) opts.push(`angle=${num(im.angle, 1)}`);
  const w = fullWidth ? `width=${relTo}` : widthOption(im, relTo);
  if (w) opts.push(w);
  if (im.extra) opts.push(im.extra);
  let code = `\\${crop ? 'adjincludegraphics' : 'includegraphics'}${opts.length ? `[${opts.join(', ')}]` : ''}{${im.path}}`;
  if (im.flip) code = `\\reflectbox{${code}}`;
  if (im.frame) code = `{\\setlength{\\fboxsep}{0pt}\\fbox{${code}}}`;
  return code;
}

/** Packages a figure needs: [{ name, options }]. */
export function figurePackages(fig) {
  const p = [{ name: 'graphicx' }];
  if (fig.images.some(hasCrop)) p.push({ name: 'adjustbox' });
  if (fig.layout === 'float' && fig.placement === 'H') p.push({ name: 'float' });
  if (fig.layout === 'float' && fig.images.length > 1) p.push({ name: 'subcaption' });
  if (fig.layout.startsWith('wrap')) p.push({ name: 'wrapfig' });
  if (fig.layout === 'inline' && fig.caption.trim()) p.push({ name: 'caption' });
  return p;
}

/** LaTeX for a figure, indented with two spaces. */
export function figureCode(fig) {
  const I = '  ';
  const label = fig.label?.trim();
  const caption = fig.caption?.trim();
  const capLines = (indent, cmd = '\\caption') => [
    ...(caption ? [`${indent}${cmd}{${caption}}`] : []),
    ...(label ? [`${indent}\\label{${label}}`] : []),
  ];
  const extra = (indent) => (fig.extraLines || []).map((l) => indent + l.trim());
  const alignCmd = { center: '\\centering', left: '\\raggedright', right: '\\raggedleft' }[fig.align] || '\\centering';

  if (fig.layout === 'inline' && fig.images.length === 1) {
    const img = imageCode(fig.images[0]);
    if (fig.align === 'center' || caption) {
      return [
        '\\begin{center}', `${I}${img}`, ...extra(I),
        ...(caption ? [`${I}\\captionof{figure}{${caption}}`] : []), ...(label && caption ? [`${I}\\label{${label}}`] : []),
        '\\end{center}',
      ].join('\n');
    }
    return fig.align === 'right' ? `\\noindent\\hfill${img}` : `\\noindent${img}`;
  }

  if (fig.layout.startsWith('wrap') && fig.images.length === 1) {
    const im = fig.images[0];
    const boxWidth = im.unit === '%' ? `${num(Math.min(im.width || 40, 90) / 100, 3)}\\linewidth` : `${num(Number(im.width), 2)}${im.unit}`;
    return [
      `\\begin{wrapfigure}{${fig.layout === 'wrap-left' ? 'l' : 'r'}}{${boxWidth}}`,
      `${I}\\centering`, `${I}${imageCode(im, { fullWidth: true })}`, ...extra(I), ...capLines(I),
      '\\end{wrapfigure}',
    ].join('\n');
  }

  const env = fig.star ? 'figure*' : 'figure';
  const lines = [`\\begin{${env}}${fig.placement ? `[${fig.placement}]` : ''}`, `${I}${alignCmd}`];
  if (fig.images.length === 1) {
    lines.push(`${I}${imageCode(fig.images[0])}`);
  } else {
    const cols = Math.max(1, Math.min(4, fig.columns || 2));
    const w = num(Math.floor((0.98 / cols - 0.01) * 100) / 100, 2);
    const panelCaptions = fig.panelLabels || fig.images.some((im) => im.subcaption?.trim()); // all or none, so (a), (b)… stay in step
    fig.images.forEach((im, i) => {
      if (i > 0) lines.push(i % cols === 0 ? `${I}\\par\\medskip` : `${I}\\hfill`);
      lines.push(`${I}\\begin{subfigure}[t]{${w}\\linewidth}`, `${I}${I}\\centering`, `${I}${I}${imageCode({ ...im, width: im.width ?? 100 })}`);
      if (panelCaptions) lines.push(`${I}${I}\\caption{${im.subcaption?.trim() || ''}}`);
      if (im.sublabel?.trim()) lines.push(`${I}${I}\\label{${im.sublabel.trim()}}`);
      lines.push(`${I}\\end{subfigure}`);
    });
  }
  lines.push(...extra(I), ...capLines(I), `\\end{${env}}`);
  return lines.join('\n');
}

// ------------------------------------------------------------------ parsing

/** Index just past the balanced group opening at `i` ('{' or '['), or -1. */
function skipGroup(s, i) {
  const open = s[i];
  const close = open === '{' ? '}' : ']';
  let depth = 0;
  for (let k = i; k < s.length; k++) {
    if (s[k] === '\\') { k++; continue; }
    if (s[k] === '%') { while (k < s.length && s[k] !== '\n') k++; continue; }
    if (s[k] === open) depth++;
    else if (s[k] === close && --depth === 0) return k + 1;
  }
  return -1;
}
const inner = (s, a, b) => s.slice(a + 1, b - 1);

function splitOptions(str) {
  const out = [];
  let depth = 0;
  let cur = '';
  for (const ch of str) {
    if (ch === '{') depth++;
    if (ch === '}') depth--;
    if (ch === ',' && depth === 0) { out.push(cur.trim()); cur = ''; } else cur += ch;
  }
  if (cur.trim()) out.push(cur.trim());
  return out;
}

function parseLength(v) {
  v = v.replace(/\s+/g, '');
  const rel = v.match(/^([\d.]*)\\(?:linewidth|textwidth|columnwidth|hsize)$/);
  if (rel) return { width: Math.round((rel[1] === '' ? 1 : parseFloat(rel[1])) * 1000) / 10, unit: '%' };
  const abs = v.match(/^([\d.]+)(cm|mm|in|pt|bp)$/);
  if (abs && LENGTH_UNITS.includes(abs[2])) {
    const n = parseFloat(abs[1]);
    return abs[2] === 'mm' ? { width: n / 10, unit: 'cm' } : abs[2] === 'in' ? { width: n * 2.54, unit: 'cm' } : abs[2] === 'cm' ? { width: n, unit: 'cm' } : { width: n * 0.03528, unit: 'cm' };
  }
  return null;
}

/** Parse "\includegraphics…" with optional \reflectbox / \fbox around it, starting at s[i]. */
function parseImageAt(s, i) {
  const im = defaultImage();
  im.width = null;
  let k = i;
  const frameRe = /^\{\s*\\setlength\{?\\fboxsep\}?\{0(?:pt)?\}\s*\\fbox\{/;
  let closers = 0;
  for (;;) {
    const rest = s.slice(k);
    let m;
    if ((m = rest.match(frameRe))) { im.frame = true; k += m[0].length; closers += 2; continue; }
    if ((m = rest.match(/^\\fbox\{/))) { im.frame = true; k += m[0].length; closers += 1; continue; }
    if ((m = rest.match(/^\\reflectbox\{/))) { im.flip = true; k += m[0].length; closers += 1; continue; }
    break;
  }
  const m = s.slice(k).match(/^\\(adj)?includegraphics\*?\s*/);
  if (!m) return null;
  k += m[0].length;
  let opts = '';
  if (s[k] === '[') { const e = skipGroup(s, k); if (e < 0) return null; opts = inner(s, k, e); k = e; }
  while (/\s/.test(s[k])) k++;
  if (s[k] !== '{') return null;
  const e = skipGroup(s, k);
  if (e < 0) return null;
  im.path = inner(s, k, e).trim();
  k = e;
  for (let c = 0; c < closers; c++) { while (/\s/.test(s[k])) k++; if (s[k] !== '}') return null; k++; }
  const extra = [];
  for (const o of splitOptions(opts)) {
    const [key, ...rest] = o.split('=');
    const val = rest.join('=').trim();
    const name = key.trim();
    if (name === 'width' && parseLength(val)) Object.assign(im, parseLength(val));
    else if (name === 'angle' && /^-?[\d.]+$/.test(val)) im.angle = parseFloat(val);
    else if (name === 'clip') { /* implied by trim */ } else if (name === 'trim' && m[1]) {
      const t = val.replace(/^\{|\}$/g, '').match(/\{?([\d.]+)\\width\}?\s+\{?([\d.]+)\\height\}?\s+\{?([\d.]+)\\width\}?\s+\{?([\d.]+)\\height\}?/);
      if (t) im.crop = { l: +t[1], b: +t[2], r: +t[3], t: +t[4] };
      else extra.push(o);
    } else extra.push(o);
  }
  if (opts.includes('clip') && !m[1] && opts.includes('trim')) extra.push('clip');
  im.extra = extra.join(', ');
  return { image: im, end: k };
}

function parseBody(body, fig, { sub = false } = {}) {
  const leftovers = [];
  let i = 0;
  const out = { images: [], caption: '', label: '' };
  while (i < body.length) {
    const rest = body.slice(i);
    let m;
    if ((m = rest.match(/^\s+/))) { i += m[0].length; continue; }
    if ((m = rest.match(/^%[^\n]*/))) { leftovers.push(m[0]); i += m[0].length; continue; }
    if ((m = rest.match(/^\\(centering|raggedright|raggedleft)\b\s*/))) {
      if (!sub) fig.align = { centering: 'center', raggedright: 'left', raggedleft: 'right' }[m[1]];
      i += m[0].length; continue;
    }
    if ((m = rest.match(/^(?:\\hfill|\\par|\\medskip|\\smallskip|\\bigskip|\\quad|\\qquad|\\noindent|\\\\(?:\[[^\]]*\])?|~)\s*/))) { i += m[0].length; continue; }
    if ((m = rest.match(/^\\(?:hspace|vspace)\*?\{[^}]*\}\s*/))) { i += m[0].length; continue; }
    if ((m = rest.match(/^\\begin\{subfigure\}\s*(?:\[[^\]]*\])?\s*\{([^}]*)\}/))) {
      const endIdx = body.indexOf('\\end{subfigure}', i);
      if (endIdx < 0) { leftovers.push(rest); break; }
      const subFig = { align: 'center' };
      const r = parseBody(body.slice(i + m[0].length, endIdx), subFig, { sub: true });
      const w = parseLength(m[1]);
      if (w && w.unit === '%') fig.columns = Math.max(1, Math.min(4, Math.round(100 / (w.width + 2))));
      for (const im of r.images) out.images.push({ ...im, subcaption: r.caption, sublabel: r.label });
      if (r.leftovers.length) leftovers.push(...r.leftovers);
      if (r.hadCaption) fig.panelLabels = true;
      i = endIdx + '\\end{subfigure}'.length;
      continue;
    }
    if ((m = rest.match(/^\\(caption|captionof\{figure\})\s*(?:\[[^\]]*\])?\s*\{/))) {
      const start = i + m[0].length - 1;
      const e = skipGroup(body, start);
      if (e < 0) { leftovers.push(rest); break; }
      out.caption = inner(body, start, e).trim();
      out.hadCaption = true;
      i = e; continue;
    }
    if ((m = rest.match(/^\\label\{([^}]*)\}/))) { out.label = m[1]; i += m[0].length; continue; }
    const img = parseImageAt(body, i);
    if (img) { out.images.push(img.image); i = img.end; continue; }
    // Unknown: keep the rest of the line.
    const nl = body.indexOf('\n', i);
    leftovers.push(body.slice(i, nl < 0 ? body.length : nl).trim());
    i = nl < 0 ? body.length : nl;
  }
  out.leftovers = leftovers.filter(Boolean);
  return out;
}

/** Parse a figure (environment or a bare \includegraphics line). Returns a figure or null. */
export function parseFigure(src) {
  const fig = defaultFigure();
  fig.panelLabels = false;
  const text = src.trim();
  let m = text.match(/^\\begin\{(figure\*?)\}\s*(?:\[([^\]]*)\])?/);
  let body;
  if (m) {
    const end = text.lastIndexOf(`\\end{${m[1]}}`);
    if (end < 0) return null;
    fig.layout = 'float';
    fig.star = m[1] === 'figure*';
    fig.placement = m[2] ?? '';
    body = text.slice(m[0].length, end);
  } else if ((m = text.match(/^\\begin\{wrapfigure\}\s*(?:\[[^\]]*\])?\s*\{([lrLRioIO])\}\s*(?:\[[^\]]*\])?\s*\{([^}]*)\}/))) {
    const end = text.lastIndexOf('\\end{wrapfigure}');
    if (end < 0) return null;
    fig.layout = /[lLiI]/.test(m[1]) ? 'wrap-left' : 'wrap-right';
    body = text.slice(m[0].length, end);
    const w = parseLength(m[2]);
    const r = parseBody(body, fig);
    if (r.images.length !== 1) return null;
    Object.assign(fig, { caption: r.caption, label: r.label, extraLines: r.leftovers, images: [{ ...r.images[0], ...(w || { width: 40, unit: '%' }) }] });
    return fig;
  } else if ((m = text.match(/^\\begin\{center\}/))) {
    const end = text.lastIndexOf('\\end{center}');
    if (end < 0) return null;
    fig.layout = 'inline';
    fig.align = 'center';
    body = text.slice(m[0].length, end);
  } else {
    fig.layout = 'inline';
    fig.align = /\\hfill/.test(text) ? 'right' : 'left';
    body = text;
  }
  const r = parseBody(body, fig);
  if (!r.images.length) return null;
  if (fig.layout === 'inline') fig.align = m ? 'center' : fig.align;
  Object.assign(fig, { caption: r.caption, label: r.label, images: r.images, extraLines: r.leftovers });
  if (r.images.length > 1) fig.panelLabels = r.images.some((im) => im.subcaption !== undefined) && fig.panelLabels;
  return fig;
}

/** Find a figure around `pos` in `text`: { from, to, figure } or null. */
export function findFigureAt(text, pos) {
  const re = /\\begin\{(figure\*?|wrapfigure)\}/g;
  let best = null;
  for (let m = re.exec(text); m && m.index <= pos; m = re.exec(text)) {
    const endTag = `\\end{${m[1]}}`;
    const end = text.indexOf(endTag, m.index);
    if (end >= 0 && end + endTag.length >= pos) best = { from: m.index, to: end + endTag.length };
  }
  if (best) {
    const figure = parseFigure(text.slice(best.from, best.to));
    return figure ? { ...best, figure } : null;
  }
  // A lone \includegraphics on the cursor's line (an inline image).
  const ls = text.lastIndexOf('\n', pos - 1) + 1;
  const le = text.indexOf('\n', pos);
  const line = text.slice(ls, le < 0 ? text.length : le);
  if (/\\(adj)?includegraphics/.test(line) && !/^\s*%/.test(line)) {
    const figure = parseFigure(line);
    if (figure && figure.extraLines.length === 0) {
      const lead = line.length - line.trimStart().length;
      return { from: ls + lead, to: ls + line.trimEnd().length, figure };
    }
  }
  return null;
}
