// The word counter is a port of latexwc 3.2 (Python). expected.json holds the Python tool's own
// output for the fixture documents; the port must reproduce every number exactly.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { analyse, parseCats, DEFAULT_EXCLUDED, renderCsv } from '../server/wordcount.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.join(here, 'fixtures', 'wordcount');
const expected = JSON.parse(fs.readFileSync(path.join(root, 'expected.json'), 'utf8'));
const VARIANTS = {
  defaults: { unit: 'words' },
  chars: { unit: 'chars' },
  chars_ws: { unit: 'chars_ws' },
  all: { unit: 'words', include: 'all' },
  mixed: { unit: 'words', include: 'formulas,bibliography', exclude: 'footnotes,captions,headings' },
};

function run(doc, v) {
  const dir = path.join(root, doc);
  const excluded = new Set([...DEFAULT_EXCLUDED].filter((c) => !parseCats(v.include).has(c)));
  for (const c of parseCats(v.exclude)) excluded.add(c);
  const r = analyse({
    mainPath: 'main.tex', unit: v.unit, excluded,
    readFile: (p) => { try { const f = path.join(dir, p); return fs.statSync(f).isFile() ? fs.readFileSync(f, 'utf8') : null; } catch { return null; } },
  });
  for (const k of ['generated', 'tool', 'file', 'files_read', 'file_fingerprints']) delete r[k];
  return JSON.parse(JSON.stringify(r));
}

for (const key of Object.keys(expected)) {
  const [doc, variant] = key.split('/');
  test(`word count matches latexwc: ${doc} (${variant})`, () => {
    assert.deepEqual(run(doc, VARIANTS[variant]), expected[key]);
  });
}

test('CSV export has one row per section plus a header', () => {
  const r = analyse({ mainPath: 'main.tex', readFile: (p) => { try { return fs.readFileSync(path.join(root, 'book', p), 'utf8'); } catch { return null; } } });
  const lines = renderCsv(r).trim().split('\r\n');
  assert.equal(lines.length, r.sections.length + 1);
  assert.match(lines[0], /^file,unit,section_id/);
});
