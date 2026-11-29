// "Tidy up": a conservative LaTeX formatter that makes source easier to read without
// changing what it typesets.
//
//  • indents the contents of environments (\begin…\end) and display maths (\[…\]),
//    except the document environment itself
//  • aligns the & columns of table rows (tabular, tabularx, longtable, array)
//  • trims trailing spaces, collapses runs of blank lines, and puts a blank line before headings
//  • never touches verbatim-like environments (verbatim, lstlisting, minted, comment…)

const VERBATIM = /^(verbatim|Verbatim|BVerbatim|lstlisting|minted|comment|filecontents)\*?$/;
const NO_INDENT = new Set(['document']);
const TABLES = /^(tabular|tabularx|tabular\*|longtable|array|tabu|supertabular)$/;
const HEADING = /^\\(part|chapter|section|subsection|subsubsection|paragraph)\*?[\s[{]/;
const TOKEN = /\\begin\{([^}]+)\}|\\end\{([^}]+)\}|(?<!\\)\\\[|(?<!\\)\\\]/g;

/** The part of a line before an unescaped %. */
export function codePart(line) {
  for (let i = 0; i < line.length; i++) {
    if (line[i] === '\\') { i++; continue; }
    if (line[i] === '%') return line.slice(0, i);
  }
  return line;
}

/** Split a table row on top-level & (not inside braces, maths, or escaped). */
function splitCells(row) {
  const cells = [];
  let depth = 0;
  let math = false;
  let start = 0;
  for (let i = 0; i < row.length; i++) {
    const ch = row[i];
    if (ch === '\\') { i++; continue; }
    if (ch === '{') depth++;
    else if (ch === '}') depth--;
    else if (ch === '$') math = !math;
    else if (ch === '&' && depth === 0 && !math) { cells.push(row.slice(start, i)); start = i + 1; }
  }
  cells.push(row.slice(start));
  return cells;
}

/** Align a block of single-line table rows so their & line up. */
const RULE = /^\\(hline|toprule|midrule|bottomrule|cline|cmidrule|addlinespace|specialrule|morecmidrules)\b/;

function alignRows(rows, indent) {
  const parsed = rows.map((line) => {
    if (RULE.test(line)) return { rule: line };
    const code = codePart(line);
    const comment = line.slice(code.length);
    const m = code.match(/^(.*?)(\\\\(?:\[[^\]]*\])?.*)?$/s);
    const body = m[1];
    const tail = (m[2] || '').trim();
    return { cells: splitCells(body).map((c) => c.trim()), tail, comment };
  });
  const widths = [];
  for (const p of parsed) {
    if (p.rule) continue;
    p.cells.forEach((c, i) => {
      if (i < p.cells.length - 1) widths[i] = Math.max(widths[i] || 0, [...c].length);
    });
  }
  return parsed.map((p) => {
    if (p.rule) return indent + p.rule;
    const cells = p.cells.map((c, i) => (i < p.cells.length - 1 ? c + ' '.repeat((widths[i] || 0) - [...c].length) : c));
    let out = indent + cells.join(' & ');
    if (p.tail) out += ` ${p.tail}`;
    if (p.comment) out += ` ${p.comment.trim()}`;
    return out.replace(/\s+$/, '');
  });
}

export function formatLatex(src, { unit = '  ' } = {}) {
  const lines = src.replace(/\r\n/g, '\n').split('\n');
  const out = [];
  const stack = [];
  let depth = 0;
  let verbatim = null;
  let blanks = 0;
  let rowBlock = [];
  let rowIndent = '';

  const flushRows = () => {
    if (!rowBlock.length) return;
    out.push(...alignRows(rowBlock, rowIndent));
    rowBlock = [];
  };
  const indentingEnv = (name) => !NO_INDENT.has(name);

  for (const raw of lines) {
    if (verbatim) {
      out.push(raw); // untouched
      if (raw.includes(`\\end{${verbatim}}`)) {
        verbatim = null;
        stack.pop();
        depth = Math.max(0, depth - 1);
      }
      continue;
    }
    const line = raw.trim();
    if (!line) {
      flushRows();
      blanks += 1;
      if (blanks === 1 && out.length) out.push('');
      continue;
    }
    blanks = 0;

    const code = codePart(line);
    // Leading closers dedent this very line.
    let lead = 0;
    const leadRe = /^\s*(?:\\end\{([^}]+)\}|\\\])/y;
    let pos = 0;
    for (;;) {
      leadRe.lastIndex = pos;
      const m = leadRe.exec(code);
      if (!m) break;
      if (!m[1] || indentingEnv(m[1])) lead += 1;
      pos = leadRe.lastIndex;
    }
    const indent = unit.repeat(Math.max(0, depth - lead));

    const inTable = stack.length && TABLES.test(stack[stack.length - 1]);
    const isRow = inTable && !/\\(begin|end)\{/.test(code) && (splitCells(code).length > 1 || RULE.test(code));
    if (isRow) {
      if (rowBlock.length && rowIndent !== indent) flushRows();
      rowIndent = indent;
      rowBlock.push(line);
    } else {
      flushRows();
      if (HEADING.test(code) && out.length && out[out.length - 1] !== '' && !/^\s*%/.test(out[out.length - 1]) && !/\\begin\{document\}/.test(out[out.length - 1])) {
        out.push('');
      }
      out.push(indent + line);
    }

    // Update the environment stack from every token on the line.
    TOKEN.lastIndex = 0;
    for (let m = TOKEN.exec(code); m; m = TOKEN.exec(code)) {
      if (m[1]) {
        stack.push(m[1]);
        if (indentingEnv(m[1])) depth += 1;
        if (VERBATIM.test(m[1]) && !code.includes(`\\end{${m[1]}}`)) { verbatim = m[1]; break; }
      } else if (m[2]) {
        const idx = stack.lastIndexOf(m[2]);
        if (idx >= 0) stack.splice(idx, 1);
        if (indentingEnv(m[2])) depth = Math.max(0, depth - 1);
      } else if (m[0] === '\\[') {
        stack.push('\\[');
        depth += 1;
      } else {
        const idx = stack.lastIndexOf('\\[');
        if (idx >= 0) stack.splice(idx, 1);
        depth = Math.max(0, depth - 1);
      }
    }
  }
  flushRows();
  while (out.length && out[out.length - 1] === '') out.pop();
  return out.join('\n') + (src.endsWith('\n') ? '\n' : '');
}

/** Environment depth at the end of `text` (used for auto-indent while typing). */
export function envDepth(text) {
  let depth = 0;
  const stack = [];
  for (const rawLine of text.split('\n')) {
    const code = codePart(rawLine);
    TOKEN.lastIndex = 0;
    for (let m = TOKEN.exec(code); m; m = TOKEN.exec(code)) {
      if (m[1]) { stack.push(m[1]); if (!NO_INDENT.has(m[1])) depth++; }
      else if (m[2]) { const i = stack.lastIndexOf(m[2]); if (i >= 0) stack.splice(i, 1); if (!NO_INDENT.has(m[2])) depth = Math.max(0, depth - 1); }
      else if (m[0] === '\\[') depth++;
      else depth = Math.max(0, depth - 1);
    }
  }
  return depth;
}
