# Changelog

All notable changes to RooTeX are listed here. Versions follow [semantic versioning](https://semver.org).

## [0.4.0]

### Added
- **Automatic backups.** Once a day RooTeX backs up the database and every project's files,
  comments and history, while it runs. Unchanged files are hard-linked to the previous backup,
  so each one costs only what changed. Kept: daily for a week, weekly for a month, monthly
  for half a year. Set `BACKUP_DIR` to put them on another disk.
  - **Server administration → Backups:** list, back up now, download as `.zip`, delete, turn
    the daily backup off. Warns when backups share a disk with the data.
  - **Restore:** `npm run restore -- <name|folder|zip>` with RooTeX stopped; in the desktop app,
    Help → Restore from a backup…. The current data is moved aside, never deleted.
- **Download all my projects** (account menu): one `.zip` with a folder per project.
- **Move a project between servers:** project menu → Download for another RooTeX gives a
  `.rootex.zip` with files, settings, comments (anchored to their text) and history. Importing it
  on any RooTeX brings all of that back; people are matched by email.

## [0.3.0]

### Added
- **Desktop app for Windows, macOS and Linux**: install by double-clicking, no command line.
  It runs RooTeX on your computer and signs you in automatically; your projects live in your
  own folder. See [docs/desktop.md](docs/desktop.md).
  - **LaTeX on first run:** uses MacTeX, TeX Live, MiKTeX or TinyTeX if present; otherwise
    downloads TinyTeX (about 75 MB) into its own folder, with a progress bar.
  - **Missing packages are installed while compiling** (with tlmgr), like MiKTeX does.
  - **Share on my network:** others on the same Wi-Fi join from their browser; the Share
    dialog shows the address to send them. The app keeps running in the tray while sharing.
  - **Updates** are checked on GitHub daily: Windows and the AppImage update themselves on
    restart; macOS and the .deb show a download link. The database is backed up before a new
    version first runs.
  - Installers built by GitHub Actions for every version tag: a per-user Windows installer,
    Mac disk images (Apple silicon and Intel), AppImage and .deb.
- **Whole blocks from a few letters:** type `\itemize`, `\figure`, `\table`, `\align`,
  `\frame`… (or pick from `\begin{`) and press Tab: the complete environment is inserted, with
  Tab stops for its parts (a figure's width, file, caption and label; a table's columns and
  headers). Commands with arguments work the same way: `\frac` → `\frac{numerator}{denominator}`.
- **Lists that behave like Word:** Enter on an `\item` starts the next one, Enter on an empty
  `\item` leaves the list, Tab / Shift+Tab on an empty `\item` nests it or moves it back out;
  Shift+Enter makes a plain new line.
- **Environments close themselves:** Enter after `\begin{…}` adds the matching `\end{…}`;
  renaming `\begin{x}` renames its `\end{x}`; the matching `\begin`/`\end` is highlighted; `\end{`
  suggests the environment that is still open; new lines are indented to their environment.
- **Typing helpers:** `$` pairs up (and wraps a selection in `$…$`); `\[`, `\(` and `\{` close
  themselves; Backspace removes an empty pair.
- **Follow references:** Ctrl+click (⌘-click) or F12 on `\ref`, `\cite`, `\input` and
  `\includegraphics` opens the label, the bibliography entry or the file; hovering a citation
  shows its authors and title, hovering a reference shows where the label is.
- **Label suggestions:** `\label{` proposes a name from the caption or section title
  (`fig:growth-economy`, `sec:introduction`).
- The project's own `\newcommand`s and environments appear in autocompletion, with Tab stops
  for their arguments.
- Text pasted from Word, a web page or an email has `% & # _ $` escaped so LaTeX prints them.
- A **Keyboard shortcuts** sheet, and switches for the typing helpers, in the ⋯ menu above the
  editor.

### Fixed
- Tab now accepts the highlighted autocompletion (it used to indent the line instead).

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
- **Font controls in the toolbar**, as in Word: font, size, underline, strikethrough, text
  colour and highlight. With a selection they style the selection; without one, font and size
  change the whole document by editing the main file's preamble (live for co-authors). 26
  fonts, each tested to compile; the menu previews them in their real typeface and shows
  which need `texlive-fonts-extra`.
- **Image dialog:** add images by upload, paste, drag and drop or from the project; set size
  (% of the text width or cm), rotation, mirroring, crop (drag on the picture), border, caption
  and label; lay them out in line, as a floating figure (with placement), or with text
  wrapping; combine several into panels (a), (b)… An **Edit image** chip reopens existing
  figures, including hand-written ones (code the dialog doesn't understand is kept).
- **Slides studio** for Beamer presentations: a Slides tab with thumbnails of every slide
  (grouped by section; drag to reorder, duplicate, rename, delete), new slides from nine
  layouts, the current slide compiled on its own in about a second with a step-by-step view of
  its animations, a theme gallery (Beamer theme, colours, fonts, aspect ratio) that previews
  your own slide, an Animations panel that explains and edits overlays ("appears from click
  2"), and presenting full screen or with a presenter view (next slide, notes, timer) and the
  slides in a second window. A new "Presentation (slides)" template.
- **Comments:** select text and comment on it (Ctrl+Alt+M); threads with replies, resolve and
  reopen; highlights follow the text as it changes. Replies are emailed to the people taking
  part, with a link straight to the discussion.
- **Suggestions (track changes):** an Editing/Suggesting switch above the editor. In Suggesting
  mode insertions show in green and deletions are struck through until an editor accepts or
  rejects them (one by one, or all at once). Reviewers always suggest, and the server only
  accepts their edits when they are recorded as their own suggestions.
- **Search and replace across the project** (Ctrl+Shift+F) with match case, whole word and
  regular expressions; replace a single match, a file, or everything (after a snapshot).
- **Email:** SMTP settings under Server administration (or "write to a folder" for testing);
  invitation emails, address confirmation for new accounts, "Forgot password?", and links the
  administrator can create by hand when email is off. New settings `PUBLIC_URL`, `SMTP_URL`
  and `MAIL_FROM`.
- Pasting or dropping an image into a LaTeX file opens the image dialog.
- Toolbar actions add the packages they need (xcolor, ulem, soul, graphicx, adjustbox,
  wrapfig, subcaption, float) to the preamble automatically.

### Changed
- Harmless package notices (epstopdf, font substitutions, "unused global option", …) and
  messages from intermediate runs no longer count as warnings: they sit in a collapsed
  "Minor messages" group. Repeated notices are folded into one line with a count.
- The paper template is now a single file.

### Fixed
- Menus taller than the window now fit and scroll instead of running off screen.
- With a narrow sidebar, its tabs show only icons (the open tab keeps its name).
- The spell checker no longer checks image paths, environment options like `[htbp]` and
  colour or font arguments.
- The workspace adapts to any window size: toolbars give way to icons, and narrow windows
  show the file panel plus one pane, or one pane at a time on phones.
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
