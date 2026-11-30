import test from 'node:test';
import assert from 'node:assert/strict';
import { parseDeck, moveFrame, duplicateFrame, deleteFrame, setFrameTitle, setDesign, readDesign, insertFrame, LAYOUTS, describeAnimation, singleFrameDocument } from '../shared/beamer.js';

const apply = (text, changes) => [...changes].sort((a, b) => b.from - a.from).reduce((t, c) => t.slice(0, c.from) + c.insert + t.slice(c.to), text);

const DECK = `\\documentclass[aspectratio=169]{beamer}
\\usetheme{Madrid}
% \\usetheme{Warsaw}
\\title{Test}
\\begin{document}

\\begin{frame}
  \\titlepage
\\end{frame}

\\section{Intro}

% The motivation slide
\\begin{frame}{Why it matters}
  \\begin{itemize}[<+->]
    \\item One
    \\item<3-> Two % a comment with \\end{frame} in it
  \\end{itemize}
  \\note{Smile}
\\end{frame}

\\begin{frame}[fragile]
  \\frametitle{Code \\& \\textbf{more}}
  \\begin{verbatim}
\\begin{frame}
  \\end{verbatim}
  Hello \\pause world \\only<2>{A}\\uncover<4->{B}
\\end{frame}
\\note{After-frame note}

\\frame{\\frametitle{Old style} Body}

\\end{document}
`;

test('parses frames, sections, titles, notes and animations', () => {
  const d = parseDeck(DECK);
  assert.equal(d.isBeamer, true);
  assert.equal(d.design.aspect, '169');
  assert.equal(d.design.theme.name, 'Madrid', 'commented-out themes are ignored');
  assert.deepEqual(d.items.map((x) => x.type), ['frame', 'section', 'frame', 'frame', 'frame']);
  const [t, a, b, c] = d.frames;
  assert.ok(t.isTitle);
  assert.equal(a.titleText, 'Why it matters');
  assert.deepEqual(a.notes, ['Smile']);
  assert.ok(DECK.slice(a.blockFrom).startsWith('% The motivation slide'));
  assert.deepEqual(b.options, ['fragile']);
  assert.equal(b.titleText, 'Code & more');
  assert.deepEqual(b.notes, ['After-frame note']);
  assert.ok(c.oldSyntax);
  assert.equal(c.titleText, 'Old style');
  assert.deepEqual(a.animations.map((x) => [x.kind, x.name, x.spec]), [['list', 'itemize', '+-'], ['cmd', 'item', '3-']]);
  assert.deepEqual(b.animations.map((x) => [x.kind, x.name, x.spec]), [['pause', 'pause', ''], ['cmd', 'only', '2'], ['cmd', 'uncover', '4-']]);
  assert.equal(describeAnimation(b.animations[2]).when, 'from click 3');
  assert.equal(describeAnimation(b.animations[1]).when, 'only at click 1');
  assert.equal(describeAnimation(a.animations[0]).when, 'points appear one by one, a click each');
});

test('move, duplicate and delete frames keep everything else', () => {
  let d = parseDeck(DECK);
  // move the fragile frame before the motivation slide
  let out = apply(DECK, moveFrame(DECK, d, 2, { before: 1 }));
  let d2 = parseDeck(out);
  assert.deepEqual(d2.frames.map((f) => f.titleText), ['', 'Code & more', 'Why it matters', 'Old style']);
  assert.deepEqual(d2.frames[1].notes, ['After-frame note'], 'the note travels with its frame');
  assert.match(out, /% The motivation slide\n\\begin\{frame\}\{Why it matters\}/);
  // and back to the end
  out = apply(out, moveFrame(out, d2, 1, { end: true }));
  assert.deepEqual(parseDeck(out).frames.map((f) => f.titleText), ['', 'Why it matters', 'Old style', 'Code & more']);
  assert.match(out, /\\end\{document\}\n$/);
  // to the top of a section
  d = parseDeck(DECK);
  out = apply(DECK, moveFrame(DECK, d, 3, { section: d.items[1] }));
  assert.deepEqual(parseDeck(out).items.map((x) => x.titleText ?? x.title), ['', 'Intro', 'Old style', 'Why it matters', 'Code & more']);
  // duplicate / delete
  out = apply(DECK, duplicateFrame(DECK, d, 1));
  assert.equal(parseDeck(out).frames.length, 5);
  assert.equal((out.match(/% The motivation slide/g) || []).length, 2);
  out = apply(DECK, deleteFrame(DECK, d, 1));
  assert.deepEqual(parseDeck(out).frames.map((f) => f.titleText), ['', 'Code & more', 'Old style']);
  assert.doesNotMatch(out, /motivation/);
  assert.doesNotMatch(out, /\n\n\n/, 'no extra blank lines left behind');
});

test('titles and design', () => {
  const d = parseDeck(DECK);
  let out = apply(DECK, setFrameTitle(DECK, d.frames[0], 'Welcome'));
  assert.match(out, /\\begin\{frame\}\{Welcome\}\n  \\titlepage/);
  out = apply(DECK, setFrameTitle(DECK, d.frames[2], 'Listing'));
  assert.match(out, /\\frametitle\{Listing\}/);
  out = apply(DECK, setDesign(DECK, 'theme', 'Warsaw'));
  assert.equal(readDesign(out).theme.name, 'Warsaw');
  out = apply(out, setDesign(out, 'color', 'beaver'));
  assert.match(out, /\\usetheme\{Warsaw\}\n\\usecolortheme\{beaver\}/);
  out = apply(out, setDesign(out, 'theme', 'default'));
  assert.equal(readDesign(out).theme, null);
  assert.match(out, /^\\documentclass\[aspectratio=169\]\{beamer\}\n\\usecolortheme\{beaver\}\n% \\usetheme/);
  out = apply(out, setDesign(out, 'aspect', '43'));
  assert.match(out, /^\\documentclass\{beamer\}/);
  out = apply(out, setDesign(out, 'aspect', '1610'));
  assert.match(out, /^\\documentclass\[aspectratio=1610\]\{beamer\}/);
});

test('new slides from layouts, and a single-frame document', () => {
  const d = parseDeck(DECK);
  for (const l of LAYOUTS) {
    const { changes } = insertFrame(DECK, d, 1, l.build({ title: 'T' }));
    const d2 = parseDeck(apply(DECK, changes));
    assert.equal(d2.frames.length, 5, l.id);
  }
  const { changes } = insertFrame(DECK, d, null, LAYOUTS[2].build({}));
  const out = apply(DECK, changes);
  assert.match(out, /\\frame\{\\frametitle\{Old style\} Body\}\n\n\\begin\{frame\}\{Title\}[\s\S]*\\end\{frame\}\n\n\\end\{document\}/);
  const single = singleFrameDocument(DECK, d, 1, { design: { theme: 'Warsaw' } });
  assert.match(single, /\\usetheme\{Warsaw\}/);
  assert.match(single, /\\section\{Intro\}/);
  assert.equal(parseDeck(single).frames.length, 1);
});
