# The RooTeX desktop app

The desktop app runs a complete RooTeX on your computer: the same editor, with your projects
kept in a folder of your own. It needs no command line and no Docker.

## Installing

Download the file for your system from the
[latest release](https://github.com/piergiuliofasciani/rootex/releases/latest):

- **Windows:** `RooTeX-Setup-<version>-x64.exe` (or `-arm64` on ARM laptops). It installs for
  your user only, so it needs no administrator password.
- **macOS:** `RooTeX-<version>-mac-arm64.dmg` for Apple silicon (M1 and later), `-x64` for Intel.
  Open it and drag RooTeX to Applications.
- **Linux:** the `.AppImage` runs anywhere (make it executable, then double-click it). On
  Ubuntu or Debian you can install the `.deb` instead.

## First launch

RooTeX isn't signed with a paid Apple or Microsoft developer certificate yet, so your system
asks once whether you trust it:

- **macOS:** the first time, macOS says it "can't verify" RooTeX. Click **Done**, open
  **System Settings → Privacy & Security**, scroll down to the message about RooTeX and click
  **Open Anyway**, then confirm. You only do this once.
- **Windows:** if SmartScreen says "Windows protected your PC", click **More info**, then
  **Run anyway**.
- **Linux:** nothing special (for the AppImage: right-click → Properties → allow executing).

## LaTeX

RooTeX looks for LaTeX you already have (MacTeX, TeX Live, MiKTeX or TinyTeX). If there is
none, it offers to download **TinyTeX**, a small TeX Live (about 75 MB), into its own folder.
Then, when a document uses a package that isn't installed yet, RooTeX installs it during the
compile, which needs the internet the first time.

TeX Live moves to a new year each spring; after that, adding packages stops working until
LaTeX is downloaded again: **Help → Reinstall LaTeX**. Your projects aren't touched.

To use a LaTeX that RooTeX didn't find, choose its folder in the setup window (the folder that
contains `pdflatex` and `latexmk`).

## Writing together

By default RooTeX only listens on your own computer. To write with others:

1. Open a project's **Share** dialog and click **Share on my network** (also in the File menu
   and the tray / menu-bar icon).
2. Invite them by email in the same dialog (no email is sent; it just lets them sign up).
3. Send them the address RooTeX shows, like `http://192.168.1.20:47800`. They open it in their
   browser and sign up with the email you invited.

They need to be on the same Wi-Fi or network, and RooTeX must be open on your computer. While
sharing is on, closing the window keeps RooTeX running in the tray / menu bar; quit from there.
The first time, your system may ask whether RooTeX may accept connections: allow it (on
Windows, on private networks).

Invite only people you trust: their documents compile on your computer. RooTeX limits LaTeX
to reading and writing inside the project, so a document can't read your other files.

To use RooTeX yourself from another device, set an email and password under your name →
**Account settings**.

## Updates

RooTeX checks GitHub for a new version when it starts and once a day (Help → Check for
updates automatically switches this off). On Windows and with the AppImage, the update
downloads in the background and installs when you restart. On macOS and with the `.deb`,
RooTeX tells you and links to the download. Before a new version first runs, a copy of the
database is kept in `data/backups`.

## Backups

RooTeX backs up all your projects once a day, with their comments and history, into
`data/backups` in its folder. To go back to one, use **Help → Restore from a backup…** and pick
a date; what was there is kept aside in `data/before-restore-…`, so nothing is lost. **Help →
Back up now** opens the list, where you can also download a backup as a `.zip`. Those backups
are on the same computer, so copy one to another drive or cloud folder now and then.

To move to another computer or a RooTeX server, use your name → **Download all my projects**,
or a project's menu → **Download for another RooTeX** to keep its comments and history, then
**Import** it there.

## Where things are

| | Windows | macOS | Linux |
|---|---|---|---|
| Projects and settings | `%APPDATA%\RooTeX` | `~/Library/Application Support/RooTeX` | `~/.config/RooTeX` |
| RooTeX's own LaTeX | `%APPDATA%\RooTeX\TinyTeX` (or `C:\ProgramData\RooTeX\TinyTeX` if your user name has spaces or accents) | `~/Library/RooTeX/TinyTeX` | `~/.config/RooTeX/TinyTeX` |
| Log | `…\RooTeX\logs\rootex.log` | `…/RooTeX/logs/rootex.log` | `…/RooTeX/logs/rootex.log` |

**Help → Open RooTeX's folder** opens it. Uninstalling the app keeps this folder; delete it
yourself to remove your projects.

## For maintainers: making a release

1. Set the new version in `package.json` and add it to `CHANGELOG.md`.
2. Commit, then tag and push: `git tag v0.3.0 && git push origin main v0.3.0`.
3. The **Desktop app** workflow builds the installers on Windows, macOS and Linux and attaches
   them to a **draft** release (about 20 minutes).
4. Open the draft on GitHub, paste the changelog section as its description, and **Publish**.
   Installed apps see the update from then on.
