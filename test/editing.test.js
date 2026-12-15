import test from 'node:test';
import assert from 'node:assert/strict';
import { EditorState } from '@codemirror/state';
import { CompletionContext } from '@codemirror/autocomplete';
import { environments, enclosingEnv, referenceAt, escapePlain } from '../client/src/editor/latex-editing.js';
import { latexCompletions } from '../client/src/editor/completions.js';

const DOC = `\\documentclass{article}
\\begin{document}
\\begin{itemize}
  \\item One % \\end{itemize} in a comment
  \\begin{enumerate}
    \\item Two
  \\end{enumerate}
\\end{itemize}
See \\ref{fig:a} and \\citep[p.~2]{smith2020, doe2019}. \\input{chapters/intro}
\\begin{figure}
  \\caption{Growth of the economy}
  \\label{}
\\end{figure}
\\end{document}
`;

test('environments pair up, ignoring comments', () => {
  const state = EditorState.create({ doc: DOC });
  const { pairs } = environments(state.doc);
  assert.deepEqual(pairs.map((p) => [p.name, !!p.end]), [['document', true], ['itemize', true], ['enumerate', true], ['figure', true]]);
  const inner = enclosingEnv(state, DOC.indexOf('Two'));
  assert.equal(inner.name, 'enumerate');
  assert.equal(enclosingEnv(state, DOC.indexOf('One')).name, 'itemize');
});

test('references under the cursor', () => {
  const state = EditorState.create({ doc: DOC });
  assert.deepEqual(pick(referenceAt(state, DOC.indexOf('fig:a') + 2)), { kind: 'label', name: 'fig:a' });
  assert.deepEqual(pick(referenceAt(state, DOC.indexOf('doe2019') + 1)), { kind: 'cite', name: 'doe2019' });
  assert.deepEqual(pick(referenceAt(state, DOC.indexOf('smith2020'))), { kind: 'cite', name: 'smith2020' });
  assert.deepEqual(pick(referenceAt(state, DOC.indexOf('chapters/intro') + 3)), { kind: 'file', name: 'chapters/intro' });
  assert.equal(referenceAt(state, DOC.indexOf('See')), null);
});
const pick = (r) => r && { kind: r.kind, name: r.name };

test('pasted plain text is escaped', () => {
  assert.equal(escapePlain('5% of A&B #1 snake_case $3'), '5\\% of A\\&B \\#1 snake\\_case \\$3');
});

function complete(doc, pos = doc.length, symbols = {}) {
  const state = EditorState.create({ doc });
  const source = latexCompletions(() => ({ labels: [], citations: [], files: [], ...symbols }));
  return source(new CompletionContext(state, pos, false));
}

test('completions: blocks, commands, \\end, labels and the project’s own commands', () => {
  let r = complete('\\begin{document}\n\\itemi');
  assert.ok(r.options.some((o) => o.label === 'itemize' && /block/.test(o.detail)), 'typing \\itemi offers the itemize block');
  r = complete('\\begin{document}\n\\fr');
  assert.ok(r.options.some((o) => o.label === 'frac'));
  r = complete('\\begin{document}\n\\begin{ite');
  assert.ok(r.options.some((o) => o.label === 'itemize'));
  r = complete('\\begin{document}\n\\begin{itemize}\n\\item a\n\\end{');
  assert.equal(r.options.find((o) => o.boost === 99)?.label, 'itemize', '\\end{ closes the open environment first');
  const fig = DOC.slice(0, DOC.indexOf('\\label{') + 7);
  r = complete(DOC, fig.length);
  assert.equal(r.options[0].label, 'fig:growth-economy');
  r = complete('\\begin{document}\n\\myc', undefined, { commands: [{ name: 'mycmd', args: 2 }] });
  assert.ok(r.options.some((o) => o.label === 'mycmd' && o.detail === 'your command'));
  r = complete('\\begin{document}\nline\\\\it');
  assert.equal(r, null, 'after \\\\ (a line break) no command list');
});
