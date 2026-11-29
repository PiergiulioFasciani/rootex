// Converting between the table editor's model and LaTeX source.
//
// Model:
//   cells:   string[][]  rich-text HTML per cell (b/i/u, plus <span class="tex-chip"> for raw LaTeX)
//   cols:    { align: 'l'|'c'|'r'|'p', width: '4cm' }[]
//   hlines:  boolean[rows + 1]   rule above row i (last entry = rule below the table)
//   vlines:  boolean[cols + 1]   line left of column j (last entry = right edge)
//   style:   'booktabs' | 'grid' | 'simple' | 'plain'   (booktabs uses \toprule/\midrule/\bottomrule)
//   header, boldFirstCol, fontSize, float, position, caption, label, captionAbove

export const STYLE_PRESETS = {
  booktabs: { label: 'Academic', hint: 'Clean horizontal rules (booktabs). The usual choice for papers.' },
  grid: { label: 'Grid', hint: 'Lines around every cell.' },
  simple: { label: 'Simple', hint: 'Lines above and below, and under the header.' },
  plain: { label: 'Plain', hint: 'No lines at all.' },
};

export function presetLines(style, rows, cols, header) {
  const h = Array(rows + 1).fill(false);
  const v = Array(cols + 1).fill(false);
  if (style === 'grid') { h.fill(true); v.fill(true); }
  if (style === 'booktabs' || style === 'simple') {
    h[0] = true;
    h[rows] = true;
    if (header && rows > 1) h[1] = true;
  }
  return { hlines: h, vlines: v };
}

export function newModel(rows = 3, cols = 3) {
  const style = 'booktabs';
  return {
    cells: Array.from({ length: rows }, () => Array(cols).fill('')),
    cols: Array.from({ length: cols }, () => ({ align: 'l', width: '4cm' })),
    ...presetLines(style, rows, cols, true),
    style,
    header: true,
    boldFirstCol: false,
    fontSize: '',
    float: true,
    position: 'ht',
    caption: '',
    label: '',
    captionAbove: true,
  };
}

// ---------------------------------------------------------------- HTML -> LaTeX

const ESCAPES = { '\\': '\\textbackslash{}', '&': '\\&', '%': '\\%', '#': '\\#', '_': '\\_', '{': '\\{', '}': '\\}', '~': '\\textasciitilde{}', '^': '\\textasciicircum{}' };

/** Escape plain text for LaTeX. Paired $…$ is kept as maths; a lone $ becomes \$. */
export function escapeText(text) {
  const parts = text.split(/(\$[^$\n]+\$)/g);
  return parts.map((p, i) => {
    if (i % 2 === 1) return p; // maths, verbatim
    return p.replace(/[\\&%#_{}~^]/g, (ch) => ESCAPES[ch]).replace(/\$/g, '\\$');
  }).join('').replace(/ /g, ' ');
}

function nodeToLatex(node) {
  if (node.nodeType === 3) return escapeText(node.nodeValue);
  if (node.nodeType !== 1) return '';
  if (node.classList?.contains('tex-chip')) return node.dataset.tex || '';
  const inner = [...node.childNodes].map(nodeToLatex).join('');
  const tag = node.tagName;
  const style = node.getAttribute?.('style') || '';
  if (tag === 'BR') return ' ';
  if (!inner.trim()) return inner;
  if (tag === 'B' || tag === 'STRONG' || /font-weight:\s*(bold|[6-9]00)/.test(style)) return `\\textbf{${inner}}`;
  if (tag === 'I' || tag === 'EM' || /font-style:\s*italic/.test(style)) return `\\textit{${inner}}`;
  if (tag === 'U' || /text-decoration[^;]*underline/.test(style)) return `\\underline{${inner}}`;
  if (tag === 'DIV' || tag === 'P') return ` ${inner}`;
  return inner;
}

export function htmlToLatex(html) {
  const tpl = document.createElement('template');
  tpl.innerHTML = html;
  return [...tpl.content.childNodes].map(nodeToLatex).join('').replace(/\s+/g, ' ').trim();
}

// ---------------------------------------------------------------- model -> LaTeX

function colSpec(model) {
  let spec = '';
  model.cols.forEach((c, j) => {
    if (model.vlines[j]) spec += '|';
    spec += c.align === 'p' ? `p{${c.width || '4cm'}}` : c.align;
  });
  if (model.vlines[model.cols.length]) spec += '|';
  return spec;
}

function rule(model, i) {
  const rows = model.cells.length;
  if (model.style !== 'booktabs') return '\\hline';
  if (i === 0) return '\\toprule';
  if (i === rows) return '\\bottomrule';
  return '\\midrule';
}

const bold = (s) => (!s || /^\\textbf\{.*\}$/.test(s) ? s : `\\textbf{${s}}`);

export function modelToLatex(model) {
  const I = '  ';
  const rows = model.cells.length;
  const tab = [];
  tab.push(`\\begin{tabular}{${colSpec(model)}}`);
  for (let i = 0; i < rows; i++) {
    if (model.hlines[i]) tab.push(`${I}${rule(model, i)}`);
    const cells = model.cells[i].map((html, j) => {
      let s = htmlToLatex(html);
      if ((model.header && i === 0) || (model.boldFirstCol && j === 0)) s = bold(s);
      return s;
    });
    tab.push(`${I}${cells.join(' & ')} \\\\`);
  }
  if (model.hlines[rows]) tab.push(`${I}${rule(model, rows)}`);
  tab.push('\\end{tabular}');

  if (!model.float) {
    const out = [];
    if (model.fontSize) out.push(`{\\${model.fontSize}`);
    out.push(...tab);
    if (model.fontSize) out.push('}');
    return out.join('\n');
  }
  const out = [`\\begin{table}[${model.position || 'ht'}]`, `${I}\\centering`];
  if (model.fontSize) out.push(`${I}\\${model.fontSize}`);
  const caption = [];
  if (model.caption.trim()) caption.push(`${I}\\caption{${escapeText(model.caption.trim())}}`);
  if (model.label.trim()) caption.push(`${I}\\label{${model.label.trim()}}`);
  if (model.captionAbove) out.push(...caption);
  out.push(...tab.map((l) => I + l));
  if (!model.captionAbove) out.push(...caption);
  out.push('\\end{table}');
  return out.join('\n');
}

export function requiredPackages(model) {
  return model.style === 'booktabs' && model.hlines.some(Boolean) ? ['booktabs'] : [];
}

// ---------------------------------------------------------------- LaTeX -> model

/** Read a balanced {...} group starting at s[i] === '{'. Returns [content, indexAfter]. */
function readGroup(s, i) {
  let depth = 0;
  for (let k = i; k < s.length; k++) {
    if (s[k] === '\\') { k++; continue; }
    if (s[k] === '{') depth++;
    else if (s[k] === '}') { depth--; if (depth === 0) return [s.slice(i + 1, k), k + 1]; }
  }
  return [s.slice(i + 1), s.length];
}

/** Split at a separator that is not escaped, not inside braces and not inside $…$. */
function splitTop(s, sep) {
  const out = [];
  let depth = 0;
  let math = false;
  let start = 0;
  for (let k = 0; k < s.length; k++) {
    const ch = s[k];
    if (ch === '\\') {
      if (sep === '\\\\' && s[k + 1] === '\\' && depth === 0 && !math) {
        out.push(s.slice(start, k));
        k += 1;
        start = k + 1;
        continue;
      }
      k++;
      continue;
    }
    if (ch === '{') depth++;
    else if (ch === '}') depth--;
    else if (ch === '$') math = !math;
    else if (sep === '&' && ch === '&' && depth === 0 && !math) {
      out.push(s.slice(start, k));
      start = k + 1;
    }
  }
  out.push(s.slice(start));
  return out;
}

function parseColSpec(spec) {
  // Expand *{n}{x}
  spec = spec.replace(/\*\{(\d+)\}\{([^{}]*)\}/g, (_m, n, x) => x.repeat(Number(n)));
  const cols = [];
  const v = [false];
  for (let k = 0; k < spec.length; k++) {
    const ch = spec[k];
    if (ch === '|') { v[cols.length] = true; continue; }
    if (ch === '@' || ch === '>' || ch === '<' || ch === '!') { if (spec[k + 1] === '{') k = readGroup(spec, k + 1)[1] - 1; continue; }
    if ('lcr'.includes(ch)) { cols.push({ align: ch, width: '4cm' }); v[cols.length] = v[cols.length] || false; continue; }
    if ('pmbX'.includes(ch)) {
      let width = '4cm';
      if (spec[k + 1] === '{') { const [w, end] = readGroup(spec, k + 1); width = w; k = end - 1; }
      cols.push({ align: 'p', width: ch === 'X' ? '4cm' : width });
      v[cols.length] = v[cols.length] || false;
    }
  }
  while (v.length < cols.length + 1) v.push(false);
  return { cols, vlines: v.map(Boolean) };
}

const esc = (t) => t.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const UNESCAPE = { '\\&': '&', '\\%': '%', '\\$': '$', '\\#': '#', '\\_': '_', '\\{': '{', '\\}': '}', '\\textbackslash{}': '\\', '\\textasciitilde{}': '~', '\\textasciicircum{}': '^' };

/** Turn a cell's LaTeX into editor HTML: formatting becomes rich text, other commands become chips. */
export function latexToHtml(src) {
  let out = '';
  let k = 0;
  const s = src.trim();
  while (k < s.length) {
    const ch = s[k];
    if (ch === '$') {
      const end = s.indexOf('$', k + 1);
      if (end > k) { out += esc(s.slice(k, end + 1)); k = end + 1; continue; }
    }
    if (ch === '~') { out += ' '; k++; continue; }
    if (ch === '{') { const [inner, end] = readGroup(s, k); out += latexToHtml(inner); k = end; continue; }
    if (ch === '\\') {
      const two = Object.keys(UNESCAPE).find((e) => s.startsWith(e, k));
      if (two) { out += esc(UNESCAPE[two]); k += two.length; continue; }
      const m = s.slice(k).match(/^\\([a-zA-Z@]+)\*?/);
      if (m) {
        const name = m[1];
        let end = k + m[0].length;
        const tags = { textbf: 'b', bfseries: null, textit: 'i', emph: 'i', underline: 'u' };
        if (tags[name] && s[end] === '{') {
          const [inner, after] = readGroup(s, end);
          out += `<${tags[name]}>${latexToHtml(inner)}</${tags[name]}>`;
          k = after;
          continue;
        }
        // Keep any other command (and its arguments) as a non-editable chip.
        while (s[end] === '[' || s[end] === '{') {
          if (s[end] === '{') end = readGroup(s, end)[1];
          else { const close = s.indexOf(']', end); end = close < 0 ? s.length : close + 1; }
        }
        const raw = s.slice(k, end);
        out += `<span class="tex-chip" contenteditable="false" data-tex="${esc(raw)}">${esc(raw)}</span>`;
        k = end;
        continue;
      }
    }
    out += esc(ch);
    k++;
  }
  return out;
}

const RULE_RE = /^\s*\\(toprule|midrule|bottomrule|hline|cline|cmidrule)(\([^)]*\))?(\[[^\]]*\])?(\{[^}]*\})?\s*/;

/** Parse the text of a table (a table float or a bare tabular) into a model, or null. */
export function latexToModel(text) {
  const begin = text.match(/\\begin\{tabular\}(\[[^\]]*\])?\{/);
  if (!begin) return null;
  const specStart = begin.index + begin[0].length - 1;
  const [spec, bodyStart] = readGroup(text, specStart);
  const endIdx = text.indexOf('\\end{tabular}', bodyStart);
  if (endIdx < 0) return null;
  const body = text.slice(bodyStart, endIdx).replace(/(^|[^\\])%.*$/gm, '$1');
  const { cols, vlines } = parseColSpec(spec);

  const rawRows = splitTop(body, '\\\\').map((r) => r.replace(/^\s*\[[^\]]*\]/, ''));
  const cells = [];
  const hlines = [];
  let usesBooktabs = false;
  let hasMulti = false;
  for (const raw of rawRows) {
    let r = raw;
    let ruleAbove = false;
    for (let m = r.match(RULE_RE); m; m = r.match(RULE_RE)) {
      if (['toprule', 'midrule', 'bottomrule', 'cmidrule'].includes(m[1])) usesBooktabs = true;
      ruleAbove = true;
      r = r.slice(m[0].length);
    }
    hlines[cells.length] = hlines[cells.length] || ruleAbove;
    if (!r.trim()) continue;
    if (/\\multi(column|row)/.test(r)) hasMulti = true;
    const parts = splitTop(r, '&').map((c) => latexToHtml(c));
    cells.push(parts);
  }
  const nCols = Math.max(cols.length, ...cells.map((r) => r.length), 1);
  while (cols.length < nCols) cols.push({ align: 'l', width: '4cm' });
  while (vlines.length < nCols + 1) vlines.push(false);
  for (const r of cells) while (r.length < nCols) r.push('');
  if (!cells.length) cells.push(Array(nCols).fill(''));
  const rows = cells.length;
  const h = Array.from({ length: rows + 1 }, (_, i) => !!hlines[i]);

  // Header detection: first row entirely bold.
  const header = rows > 1 && cells[0].every((c) => !c || /^<b>.*<\/b>$/.test(c));
  if (header) cells[0] = cells[0].map((c) => c.replace(/^<b>(.*)<\/b>$/, '$1'));

  const allV = vlines.every(Boolean);
  const allH = h.every(Boolean);
  const style = usesBooktabs ? 'booktabs' : allV && allH ? 'grid' : h.some(Boolean) || vlines.some(Boolean) ? 'simple' : 'plain';

  const floatMatch = text.match(/\\begin\{table\*?\}(?:\[([^\]]*)\])?/);
  const capMatch = text.match(/\\caption\{/);
  let caption = '';
  if (capMatch) caption = readGroup(text, capMatch.index + capMatch[0].length - 1)[0];
  const labelMatch = text.match(/\\label\{([^}]*)\}/);
  const size = text.match(/\\(tiny|scriptsize|footnotesize|small|large)\b/);

  return {
    model: {
      cells, cols, hlines: h, vlines, style, header,
      boldFirstCol: false,
      fontSize: size ? size[1] : '',
      float: !!floatMatch,
      position: floatMatch?.[1] || 'ht',
      caption: caption.replace(/\\([&%$#_{}])/g, '$1'),
      label: labelMatch ? labelMatch[1] : '',
      captionAbove: capMatch ? capMatch.index < begin.index : true,
    },
    warnings: hasMulti ? ['This table merges cells (\\multicolumn/\\multirow). Merged cells are kept as LaTeX code in grey chips; edit them in the source if needed.'] : [],
  };
}

/**
 * Find the table around a document position. Returns { from, to, text } for the enclosing
 * table float (or bare tabular), or null.
 */
export function findTableAt(doc, pos) {
  const find = (open, close) => {
    let start = doc.lastIndexOf(open, pos);
    while (start >= 0) {
      const end = doc.indexOf(close, start);
      if (end >= 0 && end + close.length >= pos) return { from: start, to: end + close.length };
      if (end < pos) return null;
      start = doc.lastIndexOf(open, start - 1);
    }
    return null;
  };
  for (const [o, c] of [['\\begin{table}', '\\end{table}'], ['\\begin{table*}', '\\end{table*}']]) {
    const r = find(o, c);
    if (r && doc.slice(r.from, r.to).includes('\\begin{tabular}')) return { ...r, text: doc.slice(r.from, r.to) };
  }
  const r = find('\\begin{tabular}', '\\end{tabular}');
  return r ? { ...r, text: doc.slice(r.from, r.to) } : null;
}
