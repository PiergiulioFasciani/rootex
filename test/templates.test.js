// Every template must compile cleanly — no errors and no warnings — in both layouts
// (one file, and one file per section). Templates whose class isn't installed are skipped.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { listTemplates, getTemplate, materialize, splitSections } from '../server/templates.js';
import { parseLog } from '../server/compile.js';
import { refineIssues } from '../server/logexplain.js';

const hasTeX = spawnSync('latexmk', ['-v']).status === 0;

test('splitSections moves each section into its own file', () => {
  const src = [
    '\\documentclass{article}', '\\begin{document}', '\\maketitle', '',
    '\\section{Introduction}\\label{sec:intro}', 'Intro text.', '',
    '\\section{Data \\& Methods}', 'Methods text.', '\\subsection{Detail}', 'More.', '',
    '\\bibliographystyle{plain}', '\\appendix', '\\section{Proofs}', 'Proof.', '\\end{document}',
  ].join('\n');
  const r = splitSections(src);
  assert.deepEqual(Object.keys(r.files), ['sections/introduction.tex', 'sections/data-methods.tex']);
  assert.match(r.files['sections/data-methods.tex'], /\\subsection\{Detail\}\nMore\.\n$/);
  assert.match(r.main, /\\input\{sections\/introduction\}\n\n\\input\{sections\/data-methods\}\n\n\\bibliographystyle/);
  assert.match(r.main, /\\appendix\n\\section\{Proofs\}/, 'appendix stays in main.tex');
});

for (const t of listTemplates()) {
  for (const layout of ['single', 'split']) {
    if (layout === 'split' && !t.splittable) continue;
    const skip = !hasTeX ? 'TeX Live not installed' : t.missing.length ? `missing ${t.missing.join(', ')}` : false;
    test(`template ${t.id} (${layout}) compiles without errors or warnings`, { skip, timeout: 180_000 }, () => {
      const dir = fs.mkdtempSync(path.join(os.tmpdir(), `rootex-tpl-${t.id}-`));
      try {
        const tpl = getTemplate(t.id);
        materialize(tpl, dir, { layout });
        if (layout === 'split') assert.ok(fs.existsSync(path.join(dir, 'sections')), 'sections folder created');
        const flag = { pdflatex: '-pdf', xelatex: '-xelatex', lualatex: '-lualatex' }[tpl.engine];
        const r = spawnSync('latexmk', [flag, '-f', '-interaction=nonstopmode', '-file-line-error', '-jobname=output', tpl.mainFile],
          { cwd: dir, encoding: 'utf8', env: { ...process.env, openin_any: 'p', openout_any: 'p', max_print_line: '10000' } });
        const log = fs.readFileSync(path.join(dir, 'output.log'), 'utf8');
        const issues = refineIssues(parseLog(log)).filter((i) => i.level === 'error' || i.level === 'warning');
        assert.deepEqual(issues.map((i) => `${i.level}: ${i.message}`), [], r.stdout.slice(-2000));
        assert.ok(fs.existsSync(path.join(dir, 'output.pdf')), 'PDF produced');
      } finally {
        fs.rmSync(dir, { recursive: true, force: true });
      }
    });
  }
}
