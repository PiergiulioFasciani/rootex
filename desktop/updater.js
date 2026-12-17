// Updates from GitHub Releases. Checked at start and once a day (unless switched off).
// Windows and the Linux AppImage download the update in the background and install it on
// restart (electron-updater). macOS (unsigned apps can't replace themselves) and the .deb
// package get a notice with a download link instead.
import { app, dialog, shell, net } from 'electron';
import electronUpdater from 'electron-updater';
import { compareVersions } from './version.js';

const { autoUpdater } = electronUpdater;
const OWNER = 'piergiuliofasciani';
const REPO = 'rootex';
const RELEASES = `https://github.com/${OWNER}/${REPO}/releases`;
const DAY = 24 * 3600_000;

const notes = (text) => String(text || '').replace(/\r/g, '').replace(/^#+\s*/gm, '').replace(/\*\*/g, '').trim().slice(0, 1200);

export function initUpdater({ settings, getWindow, quitAndInstall, log }) {
  const selfReplacing = process.platform === 'win32' || (process.platform === 'linux' && !!process.env.APPIMAGE);
  let downloaded = null;
  let checking = false;

  if (selfReplacing) {
    autoUpdater.autoDownload = false;
    autoUpdater.autoInstallOnAppQuit = true;
    autoUpdater.logger = { info: log, warn: log, error: log, debug: () => {} };
    autoUpdater.on('update-downloaded', (info) => {
      downloaded = info;
      const win = getWindow();
      dialog.showMessageBox(win, {
        type: 'info', buttons: ['Restart now', 'Later'], defaultId: 0, cancelId: 1,
        title: 'Update ready', message: `RooTeX ${info.version} is ready to install.`,
        detail: `${notes(info.releaseNotes)}\n\nIt will be installed when you restart RooTeX. Your projects are kept, and a copy of your database is saved first.`,
      }).then(({ response }) => { if (response === 0) quitAndInstall(); });
    });
  }

  /** Latest release from GitHub's API (for the platforms that can't update themselves). */
  async function latestRelease() {
    const api = (!app.isPackaged && process.env.ROOTEX_RELEASES_API) || `https://api.github.com/repos/${OWNER}/${REPO}/releases/latest`;
    const res = await net.fetch(api, { headers: { Accept: 'application/vnd.github+json', 'User-Agent': 'RooTeX' } });
    if (!res.ok) throw new Error(`GitHub answered ${res.status}`);
    return res.json();
  }

  async function check({ manual = false } = {}) {
    if (checking) return;
    if (!app.isPackaged && !process.env.ROOTEX_UPDATE_TEST) {
      if (manual) dialog.showMessageBox(getWindow(), { message: 'Updates are only checked in the installed app.' });
      return;
    }
    checking = true;
    try {
      if (selfReplacing) {
        if (downloaded) { if (manual) quitAndInstall(); return; }
        const r = await autoUpdater.checkForUpdates();
        const v = r?.updateInfo?.version;
        if (v && compareVersions(v, app.getVersion()) > 0) {
          log(`update ${v} available, downloading`);
          await autoUpdater.downloadUpdate();
        } else if (manual) {
          dialog.showMessageBox(getWindow(), { message: 'RooTeX is up to date.', detail: `You have version ${app.getVersion()}.` });
        }
        return;
      }
      const rel = await latestRelease();
      if (compareVersions(rel.tag_name, app.getVersion()) > 0) {
        const arch = process.arch === 'arm64' ? 'arm64' : 'x64';
        const want = process.platform === 'darwin' ? new RegExp(`${arch}\\.dmg$`) : /\.deb$/;
        const asset = (rel.assets || []).find((a) => want.test(a.name));
        const { response } = await dialog.showMessageBox(getWindow(), {
          type: 'info', buttons: ['Download', 'Later'], defaultId: 0, cancelId: 1,
          title: 'Update available', message: `RooTeX ${rel.tag_name.replace(/^v/, '')} is available (you have ${app.getVersion()}).`,
          detail: `${notes(rel.body)}\n\n${process.platform === 'darwin' ? 'Download it, open it and drag RooTeX to Applications, replacing the old one. Your projects are kept.' : 'Download the new package and open it to install. Your projects are kept.'}`,
        });
        if (response === 0) shell.openExternal(asset?.browser_download_url || rel.html_url || RELEASES);
      } else if (manual) {
        dialog.showMessageBox(getWindow(), { message: 'RooTeX is up to date.', detail: `You have version ${app.getVersion()}.` });
      }
    } catch (err) {
      log(`update check failed: ${err.message}`);
      if (manual) dialog.showMessageBox(getWindow(), { type: 'warning', message: 'Could not check for updates.', detail: `${err.message}\n\nYou can always find new versions at ${RELEASES}.` });
    } finally {
      checking = false;
    }
  }

  // automatic checks: shortly after start, then daily
  setTimeout(() => { if (settings.get('autoUpdate')) check(); }, 15_000);
  setInterval(() => { if (settings.get('autoUpdate')) check(); }, DAY).unref?.();

  return { check, hasDownloaded: () => !!downloaded, install: () => autoUpdater.quitAndInstall() };
}
