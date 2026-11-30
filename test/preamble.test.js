import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { analysePreamble, applyPreamble } from '../server/preamble.js';
import { fontCatalogue } from '../server/fonts.js';
import { parseLog } from '../server/compile.js';
import { refineIssues } from '../server/logexplain.js';

const DOC = `\\documentclass[a4paper]{article}
\\usepackage[T1]{fontenc}
\\usepackage{lmodern}
\\usepackage{amsmath}
\\usepackage[hidelinks]{hyperref}
\\begin{document}
Hello \\textbf{world} $x^2$.
\\end{document}
`;

test('font block: set, replace, restore', () => {
  const pal = applyPreamble(DOC, { font: 'palatino' });
  assert.match(pal, /% Font: Palatino \(chosen in RooTeX's font menu; edit freely\)\n\\usepackage\{(newpxtext|mathpazo)\}/);
  assert.match(pal, /% \[replaced by the font menu\] \\usepackage\{lmodern\}/, 'the old font package is set aside');
  assert.ok(pal.indexOf('% Font: Palatino') < pal.indexOf('hyperref'), 'inserted before hyperref');
  assert.deepEqual(analysePreamble(pal).font, { id: 'palatino', name: 'Palatino', managed: true });

  const hel = applyPreamble(pal, { font: 'helvetica' });
  assert.equal((hel.match(/% Font:/g) || []).length, 1, 'one block only');
  assert.match(hel, /\\renewcommand\{\\familydefault\}\{\\sfdefault\}/);
  assert.equal(analysePreamble(hel).font.id, 'helvetica');

  const back = applyPreamble(hel, { font: 'default' });
  assert.equal(back, DOC, 'choosing the class default restores the original exactly');
});

test('font size and packages', () => {
  const big = applyPreamble(DOC, { size: '12pt' });
  assert.match(big, /^\\documentclass\[12pt, a4paper\]\{article\}/);
  assert.match(applyPreamble(big, { size: '11pt' }), /^\\documentclass\[11pt, a4paper\]\{article\}/);
  assert.equal(analysePreamble(big).size, '12pt');

  const withPk = applyPreamble(DOC, { packages: [{ name: 'xcolor' }, { name: 'ulem', options: 'normalem' }, { name: 'amsmath' }, { name: 'bad name' }] });
  assert.match(withPk, /\\usepackage\{xcolor\}\n\\usepackage\[normalem\]\{ulem\}\n\\usepackage\[hidelinks\]\{hyperref\}/);
  assert.equal((withPk.match(/amsmath/g) || []).length, 1, 'already loaded packages are not added twice');
  assert.throws(() => applyPreamble('no preamble here', { size: '12pt' }), /preamble/);
});

test('recognises fonts set up by hand', () => {
  assert.equal(analysePreamble(DOC.replace('lmodern', 'mathptmx')).font.id, 'times');
  assert.equal(analysePreamble(DOC).font.id, 'lmodern');
  assert.equal(analysePreamble(DOC).font.managed, false);
  assert.equal(analysePreamble('\\documentclass{revtex4-2}\n\\begin{document}\n\\end{document}').standardClass, false);
});

const hasTeX = spawnSync('pdflatex', ['--version']).status === 0;
for (const f of fontCatalogue()) {
  test(`font ${f.id} compiles as document font and as a selection`, { skip: !hasTeX ? 'TeX not installed' : !f.available ? `needs ${f.needs}` : false, timeout: 60_000 }, () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), `rootex-font-${f.id}-`));
    try {
      let doc = applyPreamble(DOC, { font: f.id, size: '11pt' });
      doc = doc.replace('Hello', `Hello {\\fontfamily{${f.family}}\\selectfont selected text} and`);
      fs.writeFileSync(path.join(dir, 'main.tex'), doc);
      spawnSync('pdflatex', ['-interaction=nonstopmode', '-file-line-error', 'main.tex'], { cwd: dir, env: { ...process.env, max_print_line: '10000' } });
      const issues = refineIssues(parseLog(fs.readFileSync(path.join(dir, 'main.log'), 'utf8'))).filter((i) => i.level === 'error' || i.level === 'warning');
      assert.deepEqual(issues.map((i) => i.message), []);
      assert.ok(fs.existsSync(path.join(dir, 'main.pdf')));
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
}
