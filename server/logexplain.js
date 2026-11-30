// Turns raw TeX log entries into something a newcomer can act on:
//  - sorts them into errors, warnings worth fixing, minor messages and layout notes;
//  - folds repeats of the same message into one entry with a count;
//  - adds a plain-language explanation and a suggested fix for common problems.

// Harmless package chatter: shown only under "Minor messages", never in the badge count.
const MINOR = [
  /^epstopdf/i, // epstopdf / epstopdf-base: conversions and driver notices
  /^Font shape [`'].*' (?:undefined|in size)/i,
  /^Some font shapes were not available/i,
  /^Size substitutions with differences/i,
  /^Encoding .* has changed to /i,
  /Unused global option\(s\)/i,
  /^Command \\\S+ has changed\./i,
  /^Writing (?:or overwriting )?file/i,
  /^You have requested .*version/i,
  /^inputenc package ignored with utf8 based engines/i,
  /^fixltx2e is not required/i,
  /^Option [`'].*' has already been used/i,
  /^Unknown document class \(or package\)/i,
  /^Unknown slot number/i,
  /^Unable to apply patch/i,
  /^\s*Font .* not found/i,
  /^Overwriting .* in version/i,
  /does not support .*'protrusion'|^microtype: /i,
  /^Token not allowed in a PDF string/i,
  /^Difference \(\d+\) between bookmark levels/i,
  /^Composite letter .* will be replaced/i,
  /^The anchor of a bookmark/i,
  /^Script ['"].*['"] not explicitly supported/i,
  /^Ignoring empty anchor/i,
  /^Draft mode on\./i,
  /^The definition of \\label has changed/i, // nameref with classes that redefine \label (REVTeX…)
  /^Unable to redefine math accent/i, // amsmath with llncs and other classes that define \vec
];

// Produced on intermediate runs; latexmk reruns until they go away, so they are only noise.
const TRANSIENT = [
  /Label\(s\) may have changed/i,
  /Rerun to get/i,
  /Citation\(s\) may have changed/i,
  /^Please \(re\)run Biber/i,
  /^Please rerun LaTeX/i,
  /^There were undefined (?:references|citations)\.?$/i, // summary line: the specific ones are listed separately
  /Temporary extra page added/i,
  /rerunfilecheck/i,
];

const strip = (m) => m.replace(/^[A-Za-z0-9@._-]+: /, ''); // "natbib: Citation …" → "Citation …"
const pkgOf = (m) => (m.match(/^([A-Za-z0-9@._-]+): /) || [])[1] || '';

/** Explanations for common errors and warnings: [pattern, (match, item) => text]. */
const EXPLAIN = [
  [/Undefined control sequence\.?(?:.*near ".*(\\[A-Za-z@]+)[^\\"]*")?$/i, (m) =>
    `LaTeX doesn't know the command${m[1] ? ` ${m[1]}` : ''}. Check its spelling, or add the \\usepackage{…} that defines it to the preamble.`],
  [/File [`'](.+?)\.(sty|cls)' not found/i, (m) =>
    `The ${m[2] === 'cls' ? 'document class' : 'package'} “${m[1]}” isn't installed on this server. Check the name; if it's right, the server admin can install it (e.g. tlmgr install ${m[1]}).`],
  [/File [`'](.+?)' not found/i, (m) =>
    `The file “${m[1]}” wasn't found. Check the name and folder (names are case-sensitive) and that the file is uploaded to the project.`],
  [/Missing \$ inserted/i, () =>
    'A maths symbol is used outside maths. Wrap the formula in $…$, or write \\_ , \\^{} or \\& if you meant the character itself.'],
  [/Misplaced alignment tab character &/i, () =>
    'An & outside a table or alignment. Write \\& to print an ampersand.'],
  [/Missing \\begin\{document\}/i, () =>
    'Text appears before \\begin{document}, or the preamble has a stray character. Move it below \\begin{document}.'],
  [/\\begin\{(.+?)\} on input line (\d+) ended by \\end\{(.+?)\}/i, (m) =>
    `\\begin{${m[1]}} (line ${m[2]}) is closed by \\end{${m[3]}}. Environments must close in the reverse order they open; one \\end is missing or misspelt.`],
  [/Environment (\S+) undefined/i, (m) =>
    `There is no environment called “${m[1]}”. Check the spelling, or load the package that defines it.`],
  [/Paragraph ended before (\\\S+) was complete/i, (m) =>
    `The argument of ${m[1]} is missing a closing brace }, so it ran into the next paragraph.`],
  [/Too many \}'s|Extra \}, or forgotten/i, () =>
    'There is a } without a matching {. Remove it or add the missing {.'],
  [/Missing \} inserted|Extra alignment tab|Missing \{ inserted/i, () =>
    'Braces or table columns don\'t match up here. Check that every { has a }, and that each table row has as many & as the column layout allows.'],
  [/Unicode character (.+?) \(U\+([0-9A-F]+)\)/i, (m) =>
    `The character ${m[1]} (U+${m[2]}) isn't available with pdfLaTeX. Replace it with a LaTeX command, or switch the compiler to XeLaTeX or LuaLaTeX in the project settings.`],
  [/Can be used only in preamble/i, () =>
    'This command belongs in the preamble (before \\begin{document}). Move it up.'],
  [/Option clash for package (\S+)/i, (m) =>
    `The package ${m[1]} is loaded twice with different options. Load it once, with all the options together.`],
  [/Double (?:super|sub)script/i, () =>
    'Two ^ or two _ in a row. Group them with braces, e.g. x^{a^b} or x_{ij}.'],
  [/There's no line here to end/i, () =>
    'A \\\\ line break where there is no line to end (e.g. at the start of a paragraph). Remove it, or use a blank line or \\vspace{…} for space.'],
  [/Missing number, treated as zero|Illegal unit of measure/i, () =>
    'A length or number is missing or malformed, e.g. \\vspace{} or width=5 instead of width=5cm.'],
  [/Reference [`'](.+?)' on page \d+ undefined/i, (m) =>
    `\\ref{${m[1]}} points to a label that doesn't exist. Check the spelling, or add \\label{${m[1]}} where it should point.`],
  [/Citation [`'](.+?)' (?:on page \d+ )?undefined/i, (m) =>
    `“${m[1]}” isn't in your .bib file (or the bibliography isn't set up). Check the key, and that the document has \\bibliography{…} or \\addbibresource{…}.`],
  [/Label [`'](.+?)' multiply defined/i, (m) =>
    `The label “${m[1]}” is used twice, so references to it may point to the wrong place. Rename one of them.`],
  [/Float too large for page/i, () =>
    'A figure or table is taller than the page. Make it smaller, e.g. \\includegraphics[height=0.8\\textheight]{…}.'],
  [/[`']h' float specifier changed to [`']ht'/i, () =>
    'A figure didn\'t fit “here”, so LaTeX moved it. Usually fine; use [htbp] to give it more freedom.'],
  [/Empty [`']thebibliography' environment/i, () =>
    'The bibliography is empty because nothing is cited yet. Add \\cite{…} commands, or remove the bibliography.'],
  [/No \\author given/i, () => 'Add \\author{…} before \\maketitle.'],
  [/wrapfigure used inside a conflicting environment|Stationary wrapfigure forced to float/i, () =>
    'An image with text wrapping must sit just before a paragraph of plain text: not inside a list or abstract, and not right before a heading, list or another figure. Move it, or switch it to the “Figure” layout.'],
  [/Collapsing two consecutive wrapfigures|wrapfigure.*overlap/i, () =>
    'Two text-wrapped images are too close together. Put a paragraph between them.'],
  [/BibTeX could not open/i, () =>
    'Check that the name in \\bibliography{…} matches your .bib file (without “.bib”), and that the bibliography style exists.'],
];

function explain(message) {
  for (const [re, fn] of EXPLAIN) {
    const m = message.match(re);
    if (m) return fn(m);
  }
  return null;
}

/**
 * items: [{level: 'error'|'warning'|'typesetting', file, line, message}] from parseLog.
 * Returns the same shape with level in 'error'|'warning'|'minor'|'typesetting', an optional
 * `hint`, and `count` for messages that were folded together.
 */
export function refineIssues(items, { finalRunOk = true } = {}) {
  const out = [];
  const byKey = new Map();
  for (const it of items) {
    const msg = strip(it.message);
    let level = it.level;
    if (level === 'warning') {
      if (TRANSIENT.some((re) => re.test(msg) || re.test(it.message))) {
        if (finalRunOk) continue;
      } else if (MINOR.some((re) => re.test(msg) || re.test(it.message))) {
        level = 'minor';
      }
    }
    const hint = level === 'error' || level === 'warning' ? explain(it.message) : null;
    // Fold repeats: same level and message (ignoring line numbers), e.g. 30 font substitutions.
    const norm = `${level}|${it.message.replace(/on input line \d+/g, '').replace(/\d+(\.\d+)?pt/g, '#')}`;
    const foldable = level === 'minor' || level === 'typesetting';
    if (foldable && byKey.has(norm)) { byKey.get(norm).count += 1; continue; }
    const entry = { ...it, level, ...(hint ? { hint } : {}), count: 1, package: pkgOf(it.message) || undefined };
    if (foldable) byKey.set(norm, entry);
    out.push(entry);
  }
  const order = { error: 0, warning: 1, typesetting: 2, minor: 3 };
  return out.sort((a, b) => order[a.level] - order[b.level]);
}
