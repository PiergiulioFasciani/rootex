# Changelog

All notable changes to RooTeX are listed here. Versions follow [semantic versioning](https://semver.org).

## [0.1.0] — first public release

### Writing together
- Accounts, with one role per project: owner, editor, reviewer or viewer. Invitations by email
  and revocable share links; sign-up can be invitation-only, limited to email domains, or open.
- Real-time co-editing with live cursors (Yjs), project chat, and who's online.
- Version history: automatic snapshots when editing pauses, named versions, side-by-side
  comparison, and restore of a whole project or one file.

### Writing LaTeX
- Compiling with latexmk (pdfLaTeX, XeLaTeX, LuaLaTeX; BibTeX/Biber run automatically), with an
  optional Docker sandbox. PDF preview and a clickable list of errors and warnings.
- SyncTeX: "Find in PDF", and double-click in the PDF to jump to the source.
- Document outline across `\input`/`\include`, the current section shown while typing, folding.
- "Tidy up" (re-indent, align table columns), automatic indentation, and "Split sections into
  files".
- Visual table editor with rows, columns, borders and styles, editable as rich text.
- Autocompletion for commands, environments, labels, citation keys and file names; formatting
  toolbar; find and replace.

### Proofreading
- Spell checking in the browser (Hunspell) for English (US/UK), Italian, French, German and
  Spanish, with a personal dictionary.
- Grammar and style checking through LanguageTool (public service or your own server).
- Word count that follows `\input`: totals, limits, per-section breakdown, tables and figures,
  an audit of every counted piece, and CSV/JSON/printable exports.

### Running it
- Runs with Node.js 22 and a local TeX Live, or with Docker Compose.
- Server administration: sign-up policy, users, grammar checking.
