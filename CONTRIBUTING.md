# Contributing to RooTeX

Thanks for wanting to help! RooTeX aims to be a collaborative LaTeX editor that is as easy as
Word, as capable as Overleaf, and entirely free software you can host yourself. Bug reports,
fixes, translations, templates and features are all welcome.

## Getting set up

You need **Node.js 22.5 or newer**. For compiling documents you also need TeX Live with
`latexmk` (on macOS: [MacTeX](https://tug.org/mactex/); on Debian/Ubuntu:
`sudo apt install latexmk texlive-latex-extra`).

```bash
git clone <your fork>
cd rootex
npm install
npm run dev        # builds the client and starts the server on http://localhost:3000
```

The first account you create becomes the server administrator. After changing files in
`client/`, run `npm run build` (or `npm run dev` again) and reload the page. Server changes
need a restart.

## Tests

```bash
npm test
```

This boots a real server on a temporary data folder and drives it through the API and
WebSockets (accounts, permissions, live editing, compiling, history, SyncTeX, word count,
grammar with a mock LanguageTool). The compile and SyncTeX tests are skipped automatically
when TeX Live isn't installed. The word counter is checked against reference output from the
original `latexwc` tool in `test/fixtures/wordcount/`.

Please add or update a test when you change server behaviour. For UI changes, describe how you
tried them (browser, light and dark mode) in the pull request and add a screenshot.

## How the code is organised

- `server/` — Express + WebSocket server. One file per area (`auth.js`, `projects.js`,
  `collab.js` for Yjs rooms, `compile.js`, `history.js`, `wordcount.js`, …). Data lives in
  SQLite (`node:sqlite`) plus plain files under `DATA_DIR`.
- `client/src/` — the browser app in plain JavaScript modules (no framework), bundled with
  esbuild. `dom.js` has the small `h()` helper used to build the UI; the editor is CodeMirror 6.
- `scripts/build-client.js` — the build.

The README's "How it's built" section has more detail.

## Style

- Plain modern JavaScript (ES modules), two-space indentation, semicolons, single quotes.
  Match the code around you.
- Keep dependencies few. A new dependency needs a good reason and a licence compatible with
  the AGPL.
- Write user-facing text for people who have never used LaTeX: plain words, no jargon where an
  everyday word works.
- Database changes go in a new entry at the end of the migrations list in `server/db.js`;
  never edit one that has already shipped.

## Pull requests

1. Open an issue first for anything large, so we can agree on the approach.
2. Keep a pull request to one change. Small is good.
3. Make sure `npm test` passes; CI runs it on every pull request.

## Licence

RooTeX is licensed under the **GNU AGPL v3.0 or later**. By contributing, you agree that your
contribution is licensed under the same terms. You keep the copyright to your work.
