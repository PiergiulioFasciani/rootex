// RooTeX desktop app: runs the RooTeX server on this computer and shows it in a window.
//
// - LaTeX: an existing installation is used if found; otherwise the first-run window offers
//   to download TinyTeX into the app's folder (and missing packages are then added on demand).
// - The server listens only on this computer, unless "Share on my network" is on.
// - The window signs in as the computer's owner automatically.
// - Updates are checked on GitHub (see updater.js).
import { app, BrowserWindow, Tray, Menu, shell, dialog, utilityProcess, ipcMain, nativeImage, clipboard, Notification, session, net as enet } from 'electron';
import fs from 'node:fs';
import os from 'node:os';
import net from 'node:net';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';
import { openSettings } from './settings.js';
import { findTex, installTinyTeX, tinyBins } from './tex.js';
import { initUpdater } from './updater.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const appRoot = path.join(here, '..');
const asset = (name) => path.join(here, 'assets', name);

app.setName('RooTeX');
if (process.platform === 'win32') app.setAppUserModelId('io.github.piergiuliofasciani.rootex');
if (!app.requestSingleInstanceLock()) app.quit();

const home = app.getPath('userData'); // ~/Library/Application Support/RooTeX, %APPDATA%\RooTeX, ~/.config/RooTeX
const dataDir = path.join(home, 'data');
const logDir = path.join(home, 'logs');
const settings = openSettings(home);
fs.mkdirSync(logDir, { recursive: true });
// keep the log small: start a new one past 5 MB, keeping the previous
try { if (fs.statSync(path.join(logDir, 'rootex.log')).size > 5e6) fs.renameSync(path.join(logDir, 'rootex.log'), path.join(logDir, 'rootex.old.log')); } catch { /* no log yet */ }
const logFile = fs.createWriteStream(path.join(logDir, 'rootex.log'), { flags: 'a' });

/**
 * Where our own LaTeX goes. TeX Live does not cope with spaces or non-ASCII letters in its
 * own path, and the usual app folders often have them ("Application Support", a user name
 * with a space or an accent), so pick a plain folder.
 */
function texHomeDir() {
  const plain = (p) => /^[!-~]+$/.test(p);
  if (process.platform === 'darwin') return path.join(os.homedir(), 'Library', 'RooTeX');
  if (process.platform === 'win32') {
    if (plain(home)) return home;
    return path.join(process.env.ProgramData || 'C:\\ProgramData', 'RooTeX');
  }
  return plain(home) ? home : path.join(os.homedir(), '.rootex');
}
const texHome = texHomeDir();
const log = (...a) => logFile.write(`[${new Date().toISOString()}] ${a.join(' ')}\n`);

let tex = null; // result of findTex
let server = null; // utilityProcess
let serverPort = null;
let token = crypto.randomBytes(32).toString('base64url');
let mainWindow = null;
let tray = null;
let updater = null;
let quitting = false;
let installOnQuit = false;
let started = false; // the main window has been opened

// ------------------------------------------------------------------ helpers

function lanAddress() {
  const all = Object.values(os.networkInterfaces()).flat().filter((i) => i && i.family === 'IPv4' && !i.internal);
  const score = (a) => (/^192\.168\./.test(a) ? 3 : /^10\./.test(a) ? 2 : /^172\.(1[6-9]|2\d|3[01])\./.test(a) ? 1 : 0);
  all.sort((x, y) => score(y.address) - score(x.address));
  return all[0]?.address || null;
}

const shareUrl = () => (settings.get('share') && lanAddress() && serverPort ? `http://${lanAddress()}:${serverPort}` : null);
const localUrl = () => `http://127.0.0.1:${serverPort}`;

function portFree(port, host) {
  return new Promise((resolve) => {
    const s = net.createServer();
    s.once('error', () => resolve(false));
    s.once('listening', () => s.close(() => resolve(true)));
    s.listen(port, host);
  });
}

async function choosePort(host) {
  const first = settings.get('port') || 47800;
  for (let p = first; p < first + 50; p++) if (await portFree(p, host)) return p;
  return 0; // let the system choose
}

/** Keep a copy of the database before a new version first runs (its migrations only go forward). */
function backupOnUpgrade() {
  const last = settings.get('lastVersion');
  const now = app.getVersion();
  if (last && last !== now) {
    const dbFile = path.join(dataDir, 'rootex.db');
    if (fs.existsSync(dbFile)) {
      const dir = path.join(dataDir, 'backups');
      fs.mkdirSync(dir, { recursive: true });
      const stamp = new Date().toISOString().slice(0, 10);
      for (const ext of ['', '-wal', '-shm']) {
        if (fs.existsSync(dbFile + ext)) fs.copyFileSync(dbFile + ext, path.join(dir, `rootex-${last}-before-${now}-${stamp}.db${ext}`));
      }
      // keep the five most recent backups
      const files = fs.readdirSync(dir).filter((f) => /^rootex-.*\.db$/.test(f)).sort((a, b) => fs.statSync(path.join(dir, b)).mtimeMs - fs.statSync(path.join(dir, a)).mtimeMs);
      for (const f of files.slice(5)) for (const ext of ['', '-wal', '-shm']) fs.rmSync(path.join(dir, f + ext), { force: true });
      log(`backed up the database before upgrading ${last} → ${now}`);
    }
  }
  settings.set('lastVersion', now);
}

// ------------------------------------------------------------------ LaTeX

async function locateTex() {
  tex = await findTex({ ownDir: path.join(texHome, 'TinyTeX'), custom: settings.get('texBin') });
  // for trying the first-run window on a computer that has LaTeX (development only)
  if (process.env.ROOTEX_FORCE_TEX_SETUP && !app.isPackaged && tex.ok && tex.kind !== 'own') tex = { ok: false, problems: [] };
  log(tex.ok ? `LaTeX: ${tex.version} in ${tex.bin} (${tex.kind})` : `LaTeX not found ${tex.problems.join(' ')}`);
  return tex;
}

/** The first-run window. Resolves when LaTeX is ready or the user chose to go on without it. */
function setupWindow() {
  return new Promise((resolve) => {
    const win = new BrowserWindow({
      width: 620, height: 470, resizable: false, maximizable: false, title: 'Set up RooTeX', icon: asset('icon.png'), show: false,
      webPreferences: { preload: path.join(here, 'preload-setup.cjs'), contextIsolation: true, sandbox: true },
    });
    win.setMenuBarVisibility(false);
    let abort = null;
    let done = false;
    const finish = (value) => { if (done) return; done = true; cleanup(); win.destroy(); resolve(value); };
    const handlers = {
      'setup:info': () => ({ problems: tex?.problems || [] }),
      'setup:install': async () => {
        abort = new AbortController();
        try {
          // Chromium's network stack: uses the computer's proxy settings, like the browser does
          await installTinyTeX(texHome, { fetchImpl: (u, o) => enet.fetch(u, o), signal: abort.signal, onProgress: (p) => { if (!win.isDestroyed()) win.webContents.send('setup:progress', p); } });
          settings.set('texBin', null);
          const t = await locateTex();
          if (!t.ok) return { ok: false, message: 'LaTeX was installed but does not start. See the log in RooTeX’s folder.' };
          finish(true);
          return { ok: true };
        } catch (err) {
          log(`TinyTeX install failed: ${err.stack || err}`);
          return { ok: false, cancelled: abort.signal.aborted, message: `Could not install LaTeX: ${err.message}` };
        }
      },
      'setup:cancel': () => abort?.abort(),
      'setup:pick': async () => {
        const r = await dialog.showOpenDialog(win, { title: 'Choose the folder with pdflatex and latexmk', properties: ['openDirectory'] });
        if (r.canceled || !r.filePaths[0]) return null;
        // accept the TeX root too (we look in bin/<platform> inside it)
        const picked = r.filePaths[0];
        for (const dir of [picked, ...tinyBins(picked)]) {
          const t = await findTex({ custom: dir, env: { PATH: '' }, home: '/nonexistent' });
          if (t.ok && t.bin === dir) { settings.set('texBin', dir); tex = t; finish(true); return { ok: true }; }
        }
        return { ok: false, message: 'That folder does not contain pdflatex and latexmk.' };
      },
      'setup:again': async () => { const t = await locateTex(); if (t.ok) finish(true); return { ok: t.ok }; },
      'setup:skip': () => { settings.set('texSkipped', true); finish(false); },
      'setup:open': (_e, url) => { if (/^https:\/\//.test(url)) shell.openExternal(url); },
    };
    for (const [ch, fn] of Object.entries(handlers)) ipcMain.handle(ch, fn);
    const cleanup = () => { for (const ch of Object.keys(handlers)) ipcMain.removeHandler(ch); };
    win.on('closed', () => { abort?.abort(); if (!done) { done = true; cleanup(); resolve(null); } });
    win.once('ready-to-show', () => win.show());
    win.loadFile(path.join(here, 'setup.html'));
  });
}

// ------------------------------------------------------------------ the server

function serverEnv(host) {
  const pathParts = [];
  if (tex?.ok) pathParts.push(tex.bin);
  if (process.platform === 'darwin') pathParts.push('/usr/bin', '/bin', '/usr/sbin', '/sbin', '/opt/homebrew/bin', '/usr/local/bin');
  pathParts.push(process.env.PATH || process.env.Path || '');
  const env = {
    ...process.env,
    PATH: pathParts.filter(Boolean).join(path.delimiter),
    PORT: String(serverPort),
    HOST: host,
    DATA_DIR: dataDir,
    COMPILE_SANDBOX: 'none',
    ROOTEX_DESKTOP_TOKEN: token,
    TEX_AUTO_INSTALL: tex?.canInstallPackages ? 'true' : 'false',
    TLMGR: tex?.tlmgr || 'tlmgr',
    PUBLIC_URL: shareUrl() || '',
    // TeX may only read and write inside the project (and its own installation), not
    // elsewhere on this computer: documents from collaborators compile here too.
    openin_any: 'p',
    openout_any: 'p',
  };
  delete env.ELECTRON_RUN_AS_NODE;
  if (process.platform === 'win32') env.Path = env.PATH;
  return env;
}

async function startServer() {
  const host = settings.get('share') ? '0.0.0.0' : '127.0.0.1';
  serverPort = await choosePort(host);
  token = crypto.randomBytes(32).toString('base64url');
  log(`starting the server on ${host}:${serverPort}`);
  const child = utilityProcess.fork(path.join(appRoot, 'server', 'index.js'), [], {
    env: serverEnv(host), stdio: 'pipe', serviceName: 'RooTeX server', execArgv: ['--disable-warning=ExperimentalWarning'],
  });
  child.stdout?.on('data', (d) => logFile.write(d));
  child.stderr?.on('data', (d) => logFile.write(d));
  server = child;
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('The RooTeX server did not start in time.')), 30_000);
    child.on('message', (m) => {
      if (m?.type === 'ready') {
        clearTimeout(timer);
        serverPort = m.port;
        if (settings.get('port') !== serverPort && serverPort) settings.set('port', serverPort);
        resolve();
      } else if (m?.type === 'error') { clearTimeout(timer); reject(new Error(m.message)); }
    });
    child.on('exit', (code) => {
      clearTimeout(timer);
      if (server === child) server = null;
      log(`server exited with ${code}`);
      if (!quitting && !child.stopping) {
        dialog.showErrorBox('RooTeX stopped', `The RooTeX server stopped unexpectedly (code ${code}). Details are in:\n${path.join(logDir, 'rootex.log')}`);
        reject(new Error(`exit ${code}`));
      }
    });
  });
}

function stopServer() {
  const child = server;
  if (!child) return Promise.resolve();
  child.stopping = true;
  return new Promise((resolve) => {
    const timer = setTimeout(() => { child.kill(); resolve(); }, 5000);
    child.once('exit', () => { clearTimeout(timer); resolve(); });
    child.postMessage({ type: 'shutdown' });
  });
}

async function restartServer() {
  // come back to the same page afterwards
  let here = '/';
  try { const u = new URL(mainWindow?.webContents.getURL() || ''); if (!u.pathname.startsWith('/api/')) here = u.pathname + u.search; } catch { /* default */ }
  await stopServer();
  await startServer();
  openMain(here);
  broadcastInfo();
}

/** The computer owner's name for their account (they can change it later). */
function ownerName() {
  const user = os.userInfo().username || 'Me';
  if (process.platform === 'darwin') {
    try { const full = execFileSync('id', ['-F'], { encoding: 'utf8', timeout: 2000 }).trim(); if (full) return full; } catch { /* fall back */ }
  }
  if (process.platform === 'linux') {
    try { const full = (fs.readFileSync('/etc/passwd', 'utf8').split('\n').find((l) => l.startsWith(`${user}:`)) || '').split(':')[4]?.split(',')[0]; if (full) return full; } catch { /* fall back */ }
  }
  return user.charAt(0).toUpperCase() + user.slice(1);
}

// ------------------------------------------------------------------ windows

function openMain(url = '/') {
  const target = `${localUrl()}/api/auth/desktop?token=${encodeURIComponent(token)}&name=${encodeURIComponent(ownerName())}&next=${encodeURIComponent(url)}`;
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.loadURL(target);
    if (mainWindow.isMinimized()) mainWindow.restore();
    mainWindow.show();
    mainWindow.focus();
    return;
  }
  const saved = settings.get('window') || {};
  mainWindow = new BrowserWindow({
    width: saved.width || 1440, height: saved.height || 900, x: saved.x, y: saved.y, minWidth: 720, minHeight: 480,
    title: 'RooTeX', icon: asset('icon.png'), show: false, backgroundColor: '#ffffff',
    webPreferences: { preload: path.join(here, 'preload.cjs'), contextIsolation: true, sandbox: true, spellcheck: false },
  });
  if (saved.maximized) mainWindow.maximize();
  const isOurs = (u) => { try { const x = new URL(u); return ['127.0.0.1', 'localhost'].includes(x.hostname) && Number(x.port) === serverPort; } catch { return false; } };
  mainWindow.webContents.setWindowOpenHandler(({ url: u }) => {
    if (isOurs(u)) return { action: 'allow', overrideBrowserWindowOptions: { icon: asset('icon.png'), autoHideMenuBar: true } };
    if (/^(https?|mailto):/.test(u)) shell.openExternal(u);
    return { action: 'deny' };
  });
  mainWindow.webContents.on('will-navigate', (e, u) => { if (!isOurs(u)) { e.preventDefault(); if (/^(https?|mailto):/.test(u)) shell.openExternal(u); } });
  mainWindow.once('ready-to-show', () => mainWindow.show());
  const remember = () => {
    if (!mainWindow || mainWindow.isDestroyed()) return;
    settings.set('window', { ...mainWindow.getNormalBounds(), maximized: mainWindow.isMaximized() });
  };
  mainWindow.on('resize', debounce(remember, 500));
  mainWindow.on('move', debounce(remember, 500));
  mainWindow.on('close', (e) => {
    remember();
    // While sharing, closing the window keeps RooTeX running for the others (it stays in the tray).
    if (!quitting && settings.get('share') && tray) {
      e.preventDefault();
      mainWindow.hide();
      if (!settings.get('closeHintShown')) {
        settings.set('closeHintShown', true);
        new Notification({ title: 'RooTeX is still running', body: 'Others on your network can keep working. Quit from the RooTeX icon in the menu bar or tray.' }).show();
      }
    }
  });
  mainWindow.on('closed', () => { mainWindow = null; });
  mainWindow.loadURL(target);
}

function debounce(fn, ms) { let t; return () => { clearTimeout(t); t = setTimeout(fn, ms); }; }

// ------------------------------------------------------------------ sharing, info for the web app

function info() {
  return {
    version: app.getVersion(),
    share: !!settings.get('share'),
    shareUrl: shareUrl(),
    lanAddress: lanAddress(),
    tex: tex?.ok ? { version: tex.version, kind: tex.kind, autoInstall: !!tex.canInstallPackages } : null,
    autoUpdate: !!settings.get('autoUpdate'),
    dataDir,
  };
}

function broadcastInfo() {
  for (const w of BrowserWindow.getAllWindows()) w.webContents.send('desktop:info', info());
  buildTray();
  buildMenu();
}

async function setSharing(on) {
  if (!!settings.get('share') === on) return info();
  if (on && !lanAddress()) {
    dialog.showMessageBox(mainWindow, { type: 'warning', message: 'This computer is not connected to a network.', detail: 'Connect to Wi-Fi or a cable network and try again.' });
    return info();
  }
  settings.set('share', on);
  await restartServer();
  if (on) {
    dialog.showMessageBox(mainWindow, {
      type: 'info', message: 'Others on your network can now join.',
      detail: `Give them this link:\n${shareUrl()}\n\nThey need to be on the same Wi-Fi or network, and RooTeX must stay open on this computer. Invite them from a project's Share button. ${process.platform === 'win32' ? 'If Windows asks whether to allow RooTeX on private networks, say yes.' : process.platform === 'darwin' ? 'If macOS asks whether RooTeX may accept incoming connections, choose Allow.' : ''}`,
      buttons: ['Copy link', 'OK'], defaultId: 0,
    }).then(({ response }) => { if (response === 0) clipboard.writeText(shareUrl()); });
  }
  return info();
}

ipcMain.handle('desktop:info', () => info());
ipcMain.handle('desktop:share', (_e, on) => setSharing(on));
ipcMain.handle('desktop:copy', (_e, text) => clipboard.writeText(text));
ipcMain.handle('desktop:check-updates', () => updater?.check({ manual: true }));
ipcMain.handle('desktop:open-data', () => shell.openPath(home));

// ------------------------------------------------------------------ menus

async function reinstallTex() {
  const { response } = await dialog.showMessageBox(mainWindow, {
    type: 'question', buttons: ['Download LaTeX again', 'Cancel'], defaultId: 0, cancelId: 1,
    message: 'Download a fresh LaTeX?', detail: 'Do this once a year, when LaTeX can no longer add packages (TeX Live changes its year every spring). About 75 MB; your projects are not touched.',
  });
  if (response !== 0) return;
  await stopServer();
  const ok = await setupWindow();
  if (ok || tex?.ok) await locateTex();
  await startServer();
  openMain();
}

/** Help → Restore from a backup…: pick one, stop the server, swap the data in, start again. */
async function restoreFromBackup() {
  process.env.DATA_DIR = dataDir; // (read by the server's config when backup.js loads)
  const { listBackups, restoreBackup } = await import('../server/backup.js');
  const dir = path.join(dataDir, 'backups');
  const list = listBackups(dir).slice(0, 5);
  const when = (b) => new Date(b.createdAt).toLocaleString();
  const buttons = [...list.map((b) => `${when(b)} (${b.projects} projects)`), 'Another backup…', 'Cancel'];
  const { response } = await dialog.showMessageBox(mainWindow, {
    type: 'question', buttons, cancelId: buttons.length - 1, defaultId: buttons.length - 1, noLink: true,
    message: 'Restore which backup?',
    detail: 'All projects go back to how they were at that moment. What is there now is kept aside in RooTeX’s folder (data/before-restore-…), not deleted.',
  });
  if (response === buttons.length - 1) return;
  let source;
  if (response < list.length) source = path.join(dir, list[response].name);
  else {
    const r = await dialog.showOpenDialog(mainWindow, { title: 'Choose a RooTeX backup (a .zip, or a backup folder)', defaultPath: dir, properties: ['openFile', 'openDirectory'], filters: [{ name: 'RooTeX backup', extensions: ['zip'] }] });
    if (r.canceled || !r.filePaths[0]) return;
    source = r.filePaths[0];
  }
  let tmp = null;
  try {
    await stopServer();
    if (source.endsWith('.zip')) {
      const { default: AdmZip } = await import('adm-zip');
      tmp = path.join(dataDir, `restore-unpacked-${Date.now()}`);
      new AdmZip(source).extractAllTo(tmp, true);
      source = tmp;
    }
    const { manifest } = restoreBackup(source, dataDir);
    log(`restored the backup from ${new Date(manifest.createdAt).toISOString()}`);
    await startServer();
    openMain('/');
    dialog.showMessageBox(mainWindow, { type: 'info', message: 'Backup restored.', detail: `Your projects are back to ${new Date(manifest.createdAt).toLocaleString()}.` });
  } catch (err) {
    log(`restore failed: ${err.stack || err}`);
    if (!server) await startServer().catch(() => {});
    openMain('/');
    dialog.showErrorBox('Could not restore', err.message);
  } finally {
    if (tmp) fs.rmSync(tmp, { recursive: true, force: true });
  }
}

function buildMenu() {
  const isMac = process.platform === 'darwin';
  const template = [
    ...(isMac ? [{ role: 'appMenu' }] : []),
    { label: 'File', submenu: [
      { label: 'All projects', accelerator: 'CmdOrCtrl+Shift+H', click: () => openMain('/') },
      { type: 'separator' },
      { label: 'Share on my network', type: 'checkbox', checked: !!settings.get('share'), click: (item) => setSharing(item.checked) },
      { label: 'Copy network link', enabled: !!shareUrl(), click: () => clipboard.writeText(shareUrl()) },
      { type: 'separator' },
      isMac ? { role: 'close' } : { role: 'quit', label: 'Quit RooTeX' },
    ] },
    { role: 'editMenu' },
    { label: 'View', submenu: [{ role: 'reload' }, { role: 'toggleDevTools' }, { type: 'separator' }, { role: 'resetZoom' }, { role: 'zoomIn' }, { role: 'zoomOut' }, { type: 'separator' }, { role: 'togglefullscreen' }] },
    { role: 'windowMenu' },
    { label: 'Help', submenu: [
      { label: 'Check for updates…', click: () => updater?.check({ manual: true }) },
      { label: 'Check for updates automatically', type: 'checkbox', checked: !!settings.get('autoUpdate'), click: (item) => { settings.set('autoUpdate', item.checked); buildTray(); } },
      { type: 'separator' },
      { label: tex?.ok ? `LaTeX: ${tex.version}${tex.canInstallPackages ? ' (adds packages as needed)' : ''}` : 'LaTeX: not installed', enabled: false },
      { label: tex?.ok ? 'Reinstall LaTeX…' : 'Install LaTeX…', click: () => reinstallTex() },
      { type: 'separator' },
      { label: 'Back up now', click: () => openMain('/admin') },
      { label: 'Restore from a backup…', click: () => restoreFromBackup() },
      { label: 'Open RooTeX’s folder', click: () => shell.openPath(home) },
      { label: 'Report a problem', click: () => shell.openExternal('https://github.com/piergiuliofasciani/rootex/issues') },
      { label: `RooTeX ${app.getVersion()} on GitHub`, click: () => shell.openExternal('https://github.com/piergiuliofasciani/rootex') },
    ] },
  ];
  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}

function buildTray() {
  if (!tray) {
    const img = process.platform === 'darwin' ? nativeImage.createFromPath(asset('trayTemplate.png')) : nativeImage.createFromPath(asset('tray.png'));
    if (process.platform === 'darwin') img.setTemplateImage(true);
    tray = new Tray(img);
    tray.setToolTip('RooTeX');
    tray.on('click', () => { if (process.platform !== 'darwin') openMain(); });
  }
  tray.setContextMenu(Menu.buildFromTemplate([
    { label: 'Open RooTeX', click: () => openMain() },
    { type: 'separator' },
    { label: 'Share on my network', type: 'checkbox', checked: !!settings.get('share'), click: (item) => setSharing(item.checked) },
    { label: shareUrl() ? `Copy link: ${shareUrl()}` : 'Copy network link', enabled: !!shareUrl(), click: () => clipboard.writeText(shareUrl()) },
    { type: 'separator' },
    { label: 'Check for updates…', click: () => updater?.check({ manual: true }) },
    { label: 'Quit RooTeX', click: () => { quitting = true; app.quit(); } },
  ]));
}

// ------------------------------------------------------------------ app lifecycle

app.on('second-instance', () => openMain());
app.on('activate', () => { if (serverPort) openMain(); });

app.on('before-quit', (e) => {
  quitting = true;
  if (server) {
    e.preventDefault();
    stopServer().then(() => { if (installOnQuit) updater.install(); else app.quit(); });
  }
});

app.on('window-all-closed', () => {
  // (not while starting: the setup window closing must not quit the app)
  if (started && process.platform !== 'darwin' && !settings.get('share')) app.quit();
});

app.whenReady().then(async () => {
  try {
    log(`RooTeX ${app.getVersion()} starting (${process.platform} ${process.arch})`);
    session.defaultSession.setPermissionRequestHandler((_wc, permission, cb) => cb(['clipboard-read', 'clipboard-sanitized-write', 'fullscreen', 'notifications'].includes(permission)));
    fs.mkdirSync(dataDir, { recursive: true });
    backupOnUpgrade();
    buildMenu();
    await locateTex();
    if (!tex.ok && !settings.get('texSkipped')) {
      const r = await setupWindow();
      if (r === null) { app.quit(); return; } // closed the setup window
    }
    await startServer();
    buildMenu();
    buildTray();
    openMain();
    started = true;
    updater = initUpdater({
      settings, log, getWindow: () => mainWindow,
      quitAndInstall: () => { installOnQuit = true; quitting = true; app.quit(); },
    });
  } catch (err) {
    log(`failed to start: ${err.stack || err}`);
    dialog.showErrorBox('RooTeX could not start', `${err.message}\n\nDetails are in:\n${path.join(logDir, 'rootex.log')}`);
    app.exit(1);
  }
});
