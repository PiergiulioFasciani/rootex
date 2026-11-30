import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import { spawnSync } from 'node:child_process';
import { defaultFigure, defaultImage, figureCode, figurePackages, parseFigure, findFigureAt, autoLabel } from '../client/src/editor/figure-latex.js';
import { applyPreamble } from '../server/preamble.js';
import { parseLog } from '../server/compile.js';
import { refineIssues } from '../server/logexplain.js';

const fig = (patch = {}, images = [defaultImage('figures/plot.png')]) => ({ ...defaultFigure(), caption: 'Results by year', label: 'fig:results', ...patch, images });

const CASES = {
  simple: fig(),
  everything: fig({ placement: 'H', align: 'left' }, [{ ...defaultImage('figures/plot.png'), width: 55, angle: 90, flip: true, frame: true, crop: { l: 0.1, r: 0.05, t: 0, b: 0.2 } }]),
  exactCm: fig({ placement: 't' }, [{ ...defaultImage('figures/plot.png'), width: 6.5, unit: 'cm' }]),
  wrapRight: fig({ layout: 'wrap-right' }, [{ ...defaultImage('figures/plot.png'), width: 40 }]),
  wrapLeft: fig({ layout: 'wrap-left', caption: '' , label: '' }, [{ ...defaultImage('figures/plot.png'), width: 35 }]),
  inlineCentered: fig({ layout: 'inline', caption: '', label: '' }),
  inlineCaption: fig({ layout: 'inline' }),
  inlineRight: fig({ layout: 'inline', align: 'right', caption: '', label: '' }, [{ ...defaultImage('figures/plot.png'), width: 30 }]),
  panels: fig({ columns: 2 }, [
    { ...defaultImage('figures/a.png'), width: 100, subcaption: 'Before', sublabel: 'fig:results-a' },
    { ...defaultImage('figures/b.png'), width: 100, subcaption: 'After', sublabel: 'fig:results-b' },
    { ...defaultImage('figures/a.png'), width: 90, angle: 180, subcaption: '' },
  ]),
  star: fig({ star: true, placement: 'tb' }),
};

test('generated figures read back to the same figure', () => {
  for (const [name, f] of Object.entries(CASES)) {
    const code = figureCode(f);
    const back = parseFigure(code);
    assert.ok(back, `${name}: parses`);
    assert.equal(figureCode(back), code, `${name}: round trip\n${code}`);
  }
});

test('reads hand-written figures', () => {
  const f = parseFigure(`\\begin{figure}[ht]
  \\centering
  \\includegraphics[width=.6\\textwidth]{img/cat.jpg}
  % a comment
  \\caption[Short]{A {\\em cat} on a mat.}
  \\label{fig:cat}
\\end{figure}`);
  assert.equal(f.placement, 'ht');
  assert.deepEqual([f.images[0].path, f.images[0].width, f.images[0].unit], ['img/cat.jpg', 60, '%']);
  assert.equal(f.caption, 'A {\\em cat} on a mat.');
  assert.deepEqual(f.extraLines, ['% a comment'], 'unknown content is kept');
  const odd = parseFigure('\\begin{figure}\n\\includegraphics[scale=0.5, page=2]{x.pdf}\n\\end{figure}');
  assert.equal(odd.images[0].extra, 'scale=0.5, page=2', 'options we do not model are kept');
  assert.equal(odd.images[0].width, null);
  assert.match(figureCode(odd), /\\includegraphics\[scale=0\.5, page=2\]\{x\.pdf\}/);
});

test('finds the figure around the cursor', () => {
  const doc = `Text before.\n\n${figureCode(CASES.simple)}\n\nAn inline one: \n\\includegraphics[width=0.3\\linewidth]{logo.png}\nAfter.`;
  const at = findFigureAt(doc, doc.indexOf('Results'));
  assert.equal(doc.slice(at.from, at.to), figureCode(CASES.simple));
  const inl = findFigureAt(doc, doc.indexOf('logo') + 2);
  assert.equal(inl.figure.layout, 'inline');
  assert.equal(inl.figure.images[0].width, 30);
  assert.equal(findFigureAt(doc, 3), null);
  assert.equal(autoLabel({ caption: 'GDP per capita, 1990--2020', images: [] }), 'fig:gdp-per-capita-1990');
});

// A tiny real PNG (40×20 px) so the figures can be compiled.
function png(file) {
  const w = 40, hgt = 20;
  const raw = Buffer.concat(Array.from({ length: hgt }, (_, y) => Buffer.from([0, ...Array.from({ length: w }, (_, x) => [x * 6, y * 12, 120]).flat()])));
  const crcTable = Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
  const crc = (buf) => { let c = 0xffffffff; for (const b of buf) c = crcTable[(c ^ b) & 0xff] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
  const chunk = (type, data) => { const len = Buffer.alloc(4); len.writeUInt32BE(data.length); const td = Buffer.concat([Buffer.from(type), data]); const c = Buffer.alloc(4); c.writeUInt32BE(crc(td)); return Buffer.concat([len, td, c]); };
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(hgt, 4); ihdr[8] = 8; ihdr[9] = 2;
  fs.writeFileSync(file, Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]));
}

const hasTeX = spawnSync('pdflatex', ['--version']).status === 0;
test('every kind of figure compiles cleanly', { skip: !hasTeX && 'TeX not installed', timeout: 120_000 }, () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rootex-fig-'));
  try {
    fs.mkdirSync(path.join(dir, 'figures'));
    for (const f of ['plot.png', 'a.png', 'b.png']) png(path.join(dir, 'figures', f));
    const all = Object.values(CASES);
    const packages = all.flatMap(figurePackages);
    const filler = 'Some words to wrap around the figure, repeated to fill a paragraph. '.repeat(12);
    let doc = `\\documentclass{article}\n\\usepackage{amsmath}\n\\begin{document}\n${all.map((f, i) => `\\section{Case ${i}}\n${figureCode({ ...f, label: f.label ? `${f.label}-${i}` : '' })}\n${filler}\n\\clearpage`).join('\n')}\n\\end{document}\n`;
    doc = applyPreamble(doc, { packages });
    doc = doc.replace(/fig:results-([ab])}/g, (m, x) => m); // sub-labels stay unique per case below
    let n = 0;
    doc = doc.replace(/\\label\{fig:results-([ab])\}/g, (m, x) => `\\label{fig:results-${x}-${n++}}`);
    fs.writeFileSync(path.join(dir, 'main.tex'), doc);
    spawnSync('pdflatex', ['-interaction=nonstopmode', '-file-line-error', 'main.tex'], { cwd: dir, env: { ...process.env, max_print_line: '10000' } });
    const issues = refineIssues(parseLog(fs.readFileSync(path.join(dir, 'main.log'), 'utf8'))).filter((i) => i.level === 'error' || i.level === 'warning');
    assert.deepEqual(issues.map((i) => `${i.level}: ${i.message}`), [], doc);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
