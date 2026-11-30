import test from 'node:test';
import assert from 'node:assert/strict';
import { parseLog } from '../server/compile.js';
import { refineIssues } from '../server/logexplain.js';

const LOG = `(./main.tex
Package epstopdf-base Warning: Driver not supported, using defaults on input line 3.
LaTeX Font Warning: Font shape \`T1/cmr/m/scit' undefined
(Font)              using \`T1/cmr/m/it' instead on input line 20.
LaTeX Font Warning: Font shape \`T1/cmr/m/scit' undefined
(Font)              using \`T1/cmr/m/it' instead on input line 31.
./main.tex:12: Undefined control sequence.
l.12 Here is \\foo
                  bar.
LaTeX Warning: Reference \`fig:x' on page 1 undefined on input line 14.
LaTeX Warning: Citation \`smith2020' on page 1 undefined on input line 15.
Overfull \\hbox (12.3pt too wide) in paragraph at lines 17--18
Overfull \\hbox (1.2pt too wide) in paragraph at lines 25--26
LaTeX Warning: There were undefined references.
LaTeX Warning: Label(s) may have changed. Rerun to get cross-references right.
)`;

test('sorts, folds and explains log messages', () => {
  const items = refineIssues(parseLog(LOG));
  const by = (lvl) => items.filter((i) => i.level === lvl);
  assert.equal(by('error').length, 1);
  assert.match(by('error')[0].hint, /doesn't know the command \\foo/);
  assert.deepEqual(by('warning').map((w) => w.hint.slice(0, 12)), ['\\ref{fig:x} ', '“smith2020” ']);
  assert.equal(by('minor').length, 2, 'epstopdf + one folded font warning');
  assert.equal(by('minor').find((m) => /Font shape/.test(m.message)).count, 2);
  assert.equal(by('typesetting').length, 1);
  assert.equal(by('typesetting')[0].count, 2);
  assert.ok(!items.some((i) => /Rerun|There were undefined/.test(i.message)), 'transient messages dropped');
  assert.equal(items[0].level, 'error', 'errors first');
});
