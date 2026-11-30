# Changelog

All notable changes to RooTeX are listed here. Versions follow [semantic versioning](https://semver.org).

## [0.2.0]

### Added
- **Template gallery** with journal templates, each tested to compile with no errors or
  warnings: American Economic Review, AER: Insights (word count preset to its 7,000-word
  rule), Quarterly Journal of Economics, Econometrica, Journal of Political Economy, American
  Political Science Review (word count counts everything, as APSA does), APA 7, Physical Review
  (REVTeX 4.2), AAS journals (AASTeX), MNRAS, IEEE, ACM (acmart), Springer LNCS, Elsevier
  (elsarticle) and a Nature-style article. The gallery shows when a server's TeX installation
  lacks a class a template needs.
- When creating a project, choose **everything in one file** (now the default) or **one file
  per section**.
- The Issues panel explains common LaTeX errors and warnings in plain language and suggests a
  fix.

### Changed
- Harmless package notices (epstopdf, font substitutions, "unused global option", …) and
  messages from intermediate runs no longer count as warnings: they sit in a collapsed
  "Minor messages" group. Repeated notices are folded into one line with a count.
- The paper template is now a single file.

### Fixed
- The editor no longer jumps the PDF to the cursor after every compile (including when a
  project opens); "Find in PDF" now happens only when you ask for it.
- Layout warnings ("Overfull \\hbox…") lost their line numbers and were wrongly merged.
- "Split sections into files" for new projects keeps the bibliography and appendix in the main
  file.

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
