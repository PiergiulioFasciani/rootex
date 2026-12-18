<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="client/brand/rootex-logo-dark.svg">
    <img src="client/brand/rootex-logo-light.svg" alt="RooTeX" height="110">
  </picture>
</p>

<p align="center"><code>\underbrace{\text{RooTeX}}_{\text{open roots}}</code></p>

<p align="center">
  <a href="https://github.com/piergiuliofasciani/rootex/actions/workflows/ci.yml"><img src="https://github.com/piergiuliofasciani/rootex/actions/workflows/ci.yml/badge.svg" alt="CI"></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-AGPL--3.0--or--later-0e6b57" alt="License: AGPL-3.0-or-later"></a>
  <img src="https://img.shields.io/badge/node-%E2%89%A522.5-0e6b57" alt="Node 22.5 or later">
</p>

# RooTeX

**A self-hosted, real-time collaborative LaTeX editor.** Write papers, theses and notes together, the way you would on Overleaf, but on a server you control. Everything is free software, including the kind of features Overleaf keeps for its paid server edition (a compile sandbox, an admin panel, and on the roadmap: comments, track changes and Git).

![The RooTeX workspace: file tree and outline, the LaTeX source with a collaborator's cursor, and the PDF preview](docs/screenshots/workspace-light.png)

- **Live co-editing:** several people type in the same file at once and see each other's cursors. It's built on [Yjs](https://yjs.dev), a CRDT, so edits never overwrite each other and work resumes cleanly after a dropped connection.
- **Accounts and per-project permissions:** you have one account and can join many projects, each with its own role (owner, editor, reviewer or viewer). People join through email invitations or revocable share links.
- **Compilation on the server** with latexmk and TeX Live. It supports pdfLaTeX, XeLaTeX and LuaLaTeX, runs BibTeX/Biber automatically, enforces a timeout, and keeps shell-escape off. Compiles can optionally run in a throwaway, network-less container.
- **PDF preview** next to the source, which keeps your scroll position when it recompiles. A clickable **issues list** jumps to the right file and line, explains common errors in plain language ("LaTeX doesn't know the command `\foo`…"), and folds harmless package notices into a collapsed "minor messages" group.
- **Fonts like in Word:** pick the font and size from the toolbar, with each font's name shown in its own typeface. With text selected they style just that text; with nothing selected they set the whole document (RooTeX edits the preamble of the main file for you). Underline, strikethrough, text colour and highlight work the same way. About 25 fonts: the classic ones (Times, Palatino, Helvetica, Charter…) work on any TeX installation; the rest (EB Garamond, Libertine, Source Serif, Fira Sans, Inter…) need `texlive-fonts-extra`, and the menu shows which.
- **Images without the LaTeX:** drop, paste or upload an image, or pick one from the project, then set its size, rotation, mirroring, crop (by dragging on the picture), border, caption and label, and choose how it sits: in line with the text, as a numbered figure, or with text wrapping around it. Several images become panels (a), (b), … of one figure. Place the cursor in an existing figure and click **Edit image** to change it.
- **Templates:** a plain article, and journal templates that compile cleanly out of the box — economics (*American Economic Review*, *AER: Insights*, *QJE*, *Econometrica*, *JPE*), political science and psychology (*APSR*, APA 7), physics and astronomy (Physical Review/REVTeX, AAS/ApJ, MNRAS), computer science (IEEE, ACM, Springer LNCS) and publishers (Elsevier, Nature-style). Official classes are used where TeX Live has them; the others follow each journal's published submission rules, including word-count presets (e.g. AER: Insights's 7,000-word rule). Choose **one file** or **one file per section** when you create a project.
- **Review like in Word:** select a passage and comment on it; discussions have replies, can be resolved and reopened, and follow the text as it is edited. Switch to **Suggesting** and your edits are tracked (insertions in green, deletions struck through) for an editor to accept or reject one by one or all at once. Reviewers can only suggest — enforced on the server, not just in the browser. Replies are emailed to the people in the discussion.
- **Slides like PowerPoint, on Beamer:** when the main document is a Beamer presentation, a **Slides** tab shows every slide as a thumbnail, grouped by section. Drag to reorder; duplicate, rename or delete from the slide's menu; add slides from layouts (title, section, points, two columns, image and text, full image, table, equation, quote). The slide you're editing is previewed on its own in about a second, step by step through its animations. Pick a theme from a gallery of real previews, with colours, fonts and slide shape, and see your own slide in it before applying. The **Animations** panel lists what appears on which click (`\pause`, `\only`, `\uncover`, `\item<2->`…) and changes it. **Present** full screen, or in **presenter view** with the next slide, your `\note{}`s and a timer while the slides play in a second window. All of it edits ordinary Beamer code, so hand-written frames keep working and anything RooTeX doesn't understand is left alone.
- **Search the whole project** (Ctrl+Shift+F): match case, whole words or regular expressions, results grouped by file with their context, and replace one match, one file or everything (a snapshot is kept first, so it can be undone).
- **Editor comforts:** LaTeX highlighting; autocompletion for commands, `\ref{}` labels, `\cite{}` keys, file names and your own `\newcommand`s, accepted with Tab or Enter; whole blocks from a few letters (`\itemize`, `\figure`, `\table`… with Tab stops for their parts); lists that continue on Enter and nest on Tab, like Word; environments that close and rename themselves; Ctrl+click on `\ref`, `\cite` or `\input` to go there; a Word-style formatting toolbar; Ctrl+S to compile; optional auto-compile. The ⋯ menu above the editor lists every shortcut.
- **Multi-file projects** with folders, drag-and-drop uploads, images, `.bib` files, a "main document" setting, zip import/export, and project copies.
- **Version history:** automatic snapshots whenever editing pauses, named versions, a side-by-side "what changed" view, and one-click restore of the whole project or a single file (the state before a restore is always kept).
- **SyncTeX:** "Find in PDF" highlights the current line in the PDF; double-click the PDF to jump back to the source. After each compile the PDF scrolls to where you are typing.
- **Know where you are:** a live outline of the whole document (following `\input`), the current section shown next to the file name, section headings drawn as dividers in the editor, and a rail marking the section you're in. Sections and environments can be folded.
- **Readable source:** "Tidy up" (Shift+Alt+F) re-indents environments, aligns table columns and normalises blank lines; new lines are auto-indented as you type. "Split sections into files" moves each section into its own file with `\input`.
- **Spelling** in English (US and UK), Italian, French, German and Spanish, checked in your browser with Hunspell, so text never leaves your machine. Only prose is checked (never commands, maths, labels, citation keys or the preamble). Right-click an underlined word (or press Ctrl+.) for suggestions, "Add to my dictionary" (saved to your account, on every device) or "Ignore". The language is detected from `babel`/`polyglossia` or set per project.
- **Grammar and style** with [LanguageTool](https://languagetool.org): blue underlines for grammar, dotted amber for style, with one-click fixes. LaTeX is handed over as markup with a stand-in for what it prints (maths reads as "X", `\cite` as "[1]"), so the checker sees sentences as a reader does. The server admin chooses off, the public LanguageTool service, or a private LanguageTool server.
- **Word count** that follows `\input`/`\include` and counts the way markers do: a status-bar total with an optional limit, and a full report with the breakdown by section (own text, including subsections, running from–to), by type of text (body, abstract, footnotes, captions, table cells…), words vs numbers vs formulas, tables and figures, and every counted piece of text for auditing. You choose what counts (e.g. "body text only"); exports to CSV, JSON and a printable report with file fingerprints. It is a faithful port of the `latexwc` command-line tool and gives identical numbers.
- **Project chat**, a list of who's online, and which file each person has open.
- **Server administration:** choose who can sign up (invitation-only, specific email domains, or open), manage users, and set up grammar checking.

### Screenshots

| | |
|:-:|:-:|
| ![Dark mode, with the outline showing the current section](docs/screenshots/workspace-dark.png) | ![Visual table editor](docs/screenshots/table-editor.png) |
| Dark mode; the outline follows `\input` and shows where you are | Visual table editor: rows, columns, lines and styles, edited as rich text |
| ![Grammar suggestion with a one-click fix, and a misspelled word underlined](docs/screenshots/proofreading.png) | ![Version history comparing a named version with the one before](docs/screenshots/history.png) |
| Spelling and grammar, with one-click fixes | Version history: named versions, what changed, restore |
| ![Word count by section with a limit](docs/screenshots/word-count.png) | ![Template gallery showing economics journals](docs/screenshots/templates.png) |
| Word count by section, with a limit and running totals | Templates for journals across disciplines, as one file or one file per section |

---

## Download the app

The easiest way to use RooTeX: an app for your computer, no command line needed.

| | |
|---|---|
| **Windows** 10 or 11 | `RooTeX-Setup-….exe` |
| **macOS** 12 or later | `RooTeX-…-mac-arm64.dmg` (Apple silicon) or `…-mac-x64.dmg` (Intel) |
| **Linux** | `RooTeX-…-linux-x86_64.AppImage`, or the `.deb` for Ubuntu and Debian |

**[Get them from the latest release →](https://github.com/piergiuliofasciani/rootex/releases/latest)**

The first time it opens, RooTeX looks for LaTeX on your computer. If there is none, it offers to download a small one (TinyTeX, about 75 MB) that adds any other package a document needs the first time it's used. To write together, open a project's **Share** dialog and choose **Share on my network**: people on the same Wi-Fi join from their browser while RooTeX is open on your computer. RooTeX checks for new versions once a day (you can switch this off in the Help menu).

The app isn't signed with a paid developer certificate yet, so the first launch needs one extra click; [here is what to do on each system](docs/desktop.md#first-launch).

For a server that stays on for a whole group, use Docker instead:

## Quick start (server)

### With Docker (recommended: includes TeX Live)

```bash
git clone https://github.com/piergiuliofasciani/rootex.git rootex && cd rootex
mkdir -p data               # on Linux also: sudo chown 1000:1000 data
docker compose up -d        # first build downloads TeX Live (~2 GB), be patient
```

Open <http://localhost:3000>. **The first account you create becomes the administrator.**

To install *all* of TeX Live (~5 GB), build with `docker compose build --build-arg TEXLIVE=texlive-full`.

### Without Docker

You need Node.js 22.5 or later, and a TeX distribution that provides `latexmk` (TeX Live or MacTeX).

```bash
git clone https://github.com/piergiuliofasciani/rootex.git rootex && cd rootex
npm install
npm run build      # bundles the browser client into ./public
npm start          # http://localhost:3000
```

Run the test suite with `npm test`. It boots a real server and checks accounts, permissions, live sync, compilation, history, SyncTeX and the word counter.

For a step-by-step guide to running RooTeX on your own computer and inviting people from outside your network, see **[docs/self-hosting.md](docs/self-hosting.md)**.

---

## Collaborating with others

RooTeX runs on one machine, and everyone else connects to it with a browser.

| Situation | What to do |
|---|---|
| Same Wi-Fi or office network | Share `http://<your-computer's-IP>:3000`. |
| Collaborators elsewhere, quickly | Run a [Cloudflare Tunnel](https://developers.cloudflare.com/cloudflare-one/connections/connect-networks/) (`cloudflared tunnel --url http://localhost:3000`) and share the `https://…trycloudflare.com` address it prints. No router or DNS settings needed. |
| Collaborators elsewhere, privately | Install [Tailscale](https://tailscale.com) on each machine and share the Tailscale address. Nothing is exposed to the internet. |
| A permanent server | Put RooTeX behind a reverse proxy with HTTPS (see below), and set `SECURE_COOKIES=true`. |

Example [Caddy](https://caddyserver.com) configuration, which gets an automatic HTTPS certificate:

```
latex.example.org {
    reverse_proxy localhost:3000
}
```

nginx works too. Remember to forward WebSocket upgrades (`proxy_set_header Upgrade $http_upgrade; proxy_set_header Connection "upgrade";`).

### Roles

| Role | Read & download | Compile | Chat | Edit files | Manage sharing |
|---|:-:|:-:|:-:|:-:|:-:|
| Viewer | ✓ | ✓ | ✓ | | |
| Reviewer | ✓ | ✓ | ✓ | comments and suggestions only | |
| Editor | ✓ | ✓ | ✓ | ✓ | |
| Owner | ✓ | ✓ | ✓ | ✓ | ✓ |

Roles are enforced **on the server**, including on the live-editing connection: a viewer's keystrokes are discarded there, not just hidden in the browser, and a reviewer's edits are accepted only if they are recorded as their own suggestions. If you change someone's role or remove them, the change applies immediately to their open session.

---

## Configuration

All settings are environment variables.

| Variable | Default | Meaning |
|---|---|---|
| `PORT` / `HOST` | `3000` / `0.0.0.0` | Where to listen |
| `DATA_DIR` | `./data` | Database, project files, build cache |
| `BACKUP_DIR` | `DATA_DIR/backups` | Where the daily backups go; best on another disk |
| `SECURE_COOKIES` | `false` | Set to `true` when served over HTTPS |
| `SESSION_DAYS` | `30` | How long a sign-in lasts |
| `COMPILE_TIMEOUT` | `90` | Seconds before a compile is stopped |
| `COMPILE_SANDBOX` | `none` | `none` runs latexmk directly; `docker` runs each compile in its own container |
| `COMPILE_IMAGE` | `rootex:latest` | Image used for sandboxed compiles (the image built by the compose file) |
| `HOST_DATA_DIR` | | Host path of `DATA_DIR`, needed when RooTeX itself runs in Docker with `COMPILE_SANDBOX=docker` |
| `COMPILE_MEMORY` / `COMPILE_CPUS` | `1g` / `1` | Limits for each sandboxed compile |
| `MAX_UPLOAD_MB` | `50` | Largest single upload |
| `SOURCE_URL` | this repository | Link shown under "About RooTeX". The AGPL asks that people using your server can get its source: if you run a modified version, point this at your code. |
| `PUBLIC_URL` | | The address people use to reach RooTeX (e.g. `https://latex.example.org`), used in links inside emails. Without it, RooTeX uses the address of the request. |
| `SMTP_URL` | | Default mail server, e.g. `smtps://user:password@smtp.example.org:465`. The setting under **Server administration** overrides it. |
| `MAIL_FROM` | | Sender of RooTeX's emails, e.g. `RooTeX <latex@example.org>` |
| `LANGUAGETOOL_URL` | | Default LanguageTool server for grammar checking (e.g. `http://localhost:8081`). The setting under **Server administration** overrides it. |

The sign-up policy (invitation-only, email domains, or open), email and grammar checking are set in the app under **Server administration**.

### Email

With email set up, RooTeX sends invitations, asks new accounts to confirm their address, lets people reset a forgotten password, and notifies people of replies to their comments. Under **Server administration → Email**, choose:

- **Off** (the default): no email. The administrator can still confirm accounts and make password-reset links by hand from the user list.
- **SMTP:** any mail server or provider (your university's, Gmail with an app password, Fastmail, Mailgun, …). "Save and send a test" checks the settings.
- **Write to a folder:** messages are saved as files in `DATA_DIR/outbox` instead of being sent. Useful for trying things out.

### Grammar checking (LanguageTool)

Spelling works out of the box. Grammar needs a LanguageTool server; pick one under **Server administration → Grammar and style checking**:

- **Public LanguageTool service:** no setup, but paragraphs are sent to languagetool.org and the free tier allows about 20 checks a minute for the whole RooTeX server. Fine to try; not for confidential drafts.
- **Your own server** (private, unlimited, about 1 GB of memory):
  ```bash
  brew install languagetool            # macOS
  languagetool-server --port 8081 --allow-origin
  # or: docker run -d -p 8081:8010 erikvl87/languagetool
  ```
  Then choose "My own LanguageTool server", enter `http://localhost:8081`, and press **Save and test**.

---

## Security model, and what to know

- **Passwords** are hashed with scrypt. Sessions are random tokens, stored hashed, in `HttpOnly`, `SameSite=Lax` cookies. Every state-changing request needs a custom header, and WebSocket upgrades check the request's origin.
- **Compilation without the sandbox** (the default) restricts TeX: `openin_any=p` and `openout_any=p` confine reads and writes to the project, and shell-escape is off. That is fine for a group that trusts each other. **If strangers can sign up, use the Docker sandbox** (`docker-compose.sandbox.yml`). Each compile then runs in a fresh container with no network, dropped capabilities and CPU, memory and process limits.
- **Email addresses** are confirmed when email is set up: a new account can do nothing until its owner clicks the link sent to the address, and invitations are only claimed after that. With email off, addresses are not checked, so keep sign-up on invitation-only or domain mode and only invite people you know.
- **Reporting vulnerabilities:** see [SECURITY.md](SECURITY.md).
- **Backups:** RooTeX backs up the database and all projects once a day into `BACKUP_DIR`, keeping a week of daily, a month of weekly and half a year of monthly backups. Restore with `npm run restore`. See [self-hosting: backups](docs/self-hosting.md#6-backups-and-updates).

---

## How it's built

```
server/
  index.js      HTTP + WebSocket entry point, upgrade authentication
  auth.js       accounts, sessions, sign-up policy, invitation claiming
  projects.js   projects, members, invites, share links, files, compile, zip, chat history
  collab.js     Yjs rooms: sync, awareness (cursors), persistence of text + CRDT state
  events.js     per-project channel: presence, chat, tree/compile/role notifications
  compile.js    latexmk runner (local or Docker sandbox) and TeX log parser
  storage.js    on-disk layout and path safety
  db.js         SQLite (node:sqlite) schema and migrations
  history.js    snapshots and restore;  synctex.js  PDF ↔ source;  outline.js  document outline
  wordcount.js  the latexwc word-count engine (JS port, tested against the Python original)
  writing.js    word-count API, personal dictionary, document language, LanguageTool proxy
  comments.js   comment threads;  search.js  project-wide search;  mail.js  email and one-time links
  slides.js     slide ↔ PDF page map, single-slide previews, theme samples
shared/
  beamer.js     reading and editing Beamer source (used by both server and browser)
client/src/
  editor/       CodeMirror 6 editor, file tree, pdf.js viewer, toolbar, completions, share dialog,
                review (suggestions, comments), slides studio and presenter
  pages/        sign-in, dashboard, admin, join-by-link
```

**Data on disk:** each project has a `files/` folder holding plain files (what gets compiled and zipped), a `ydocs/` folder with the CRDT state, a `build/` folder for latexmk, a `preview/` folder for single-slide previews, and an `output/` folder for the last PDF and log. Because sources are plain files, you can back them up, inspect them or migrate them without RooTeX.

**Stack:** Node 22, Express 5, `ws`, Yjs, SQLite via `node:sqlite`, CodeMirror 6, pdf.js and esbuild. No front-end framework: the client is plain JavaScript modules, which keeps the barrier for contributors low.

---

## Roadmap

RooTeX 0.3 covers writing together, compiling, history, proofreading, word counts, review (comments and suggestions), slides, and a desktop app. Next, roughly in this order:

1. **Easier for Word users:** a visual editing mode over the same LaTeX, equation previews, and more templates (theses, CVs).
2. **Bridges:** DOCX import and export (via Pandoc), DOI lookup and Zotero, Git sync (RooTeX as a Git remote, and pushing to GitHub/GitLab/Codeberg), @mentions and notifications.
3. **Bigger installations:** university single sign-on (OIDC/SAML), storage quotas, and running across several machines.

Every integration is configured by whoever runs the server; RooTeX never depends on a central service. Ideas and help are welcome — see [CONTRIBUTING.md](CONTRIBUTING.md).

---

## License

RooTeX is free software: you can redistribute it and/or modify it under the terms of the **GNU Affero General Public License** as published by the Free Software Foundation, either version 3 of the License, or (at your option) any later version. See [LICENSE](LICENSE).

In short: you can use RooTeX for anything, including running it for your university or company. If you modify it and let other people use your modified version over a network, you must offer them its source code too (set `SOURCE_URL` to point at it). Third-party components keep their own licences; see [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).
