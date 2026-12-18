# Third-party notices

RooTeX is licensed under the GNU Affero General Public License v3.0 or later (see `LICENSE`).
It is built on the open-source work below. Each component keeps its own licence; all are
compatible with distributing RooTeX under the AGPL. The full licence texts ship with each
package in `node_modules/`, and the build copies each dictionary's licence next to it as
`public/dicts/<lang>.LICENSE.txt`.

## Shipped to the browser

| Component | Licence | Used for |
|---|---|---|
| [CodeMirror 6](https://codemirror.net) (`codemirror`, `@codemirror/*`) | MIT | The editor |
| [Yjs](https://yjs.dev), `y-codemirror.next`, `y-websocket`, `y-protocols`, `lib0` | MIT | Real-time collaboration (CRDT) |
| [pdf.js](https://mozilla.github.io/pdf.js/) (`pdfjs-dist`) | Apache-2.0 | PDF preview |
| [hunspell-asm](https://github.com/kwonoj/hunspell-asm) (Hunspell compiled to WebAssembly) | MIT (Hunspell: MPL-1.1 / GPL-2.0 / LGPL-2.1) | Spell checking |
| `diff` (jsdiff) | BSD-3-Clause | Version comparison |

## Spelling dictionaries ([wooorm/dictionaries](https://github.com/wooorm/dictionaries))

| Package | Language | Licence |
|---|---|---|
| `dictionary-en` | English (US) | MIT AND BSD |
| `dictionary-en-gb` | English (UK) | MIT AND BSD |
| `dictionary-it` | Italian | GPL-3.0 |
| `dictionary-fr` | French | MPL-2.0 |
| `dictionary-de` | German | GPL-2.0 OR GPL-3.0 |
| `dictionary-es` | Spanish | GPL-3.0 OR LGPL-3.0 OR MPL-1.1 |

## Server

| Component | Licence |
|---|---|
| [Express](https://expressjs.com) | MIT |
| [ws](https://github.com/websockets/ws) | MIT |
| Yjs, y-protocols, lib0 | MIT |
| adm-zip | MIT |
| [yazl](https://github.com/thejoshwolfe/yazl) | MIT |
| diff | BSD-3-Clause |

Compilation uses your local [TeX Live](https://tug.org/texlive/) and `latexmk`, which are not
distributed with RooTeX. Grammar checking optionally talks to a [LanguageTool](https://languagetool.org)
server (LGPL-2.1), which is also not distributed with RooTeX.

## Brand

The RooTeX wordmark was drawn from **Newsreader** (SIL Open Font License 1.1) and is included
as outlined SVG paths; no font files are distributed. The RooTeX name and logo are used to
identify this project; see `docs/brand.md`.

## Word counter

`server/wordcount.js` is a JavaScript port of `latexwc` 3.2, a word counter for LaTeX written
by Piergiulio Fasciani and contributed to RooTeX under the same licence as the rest of the code.
