// What the RooTeX web app may ask of the desktop app: network sharing and a few shortcuts.
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('rootexDesktop', {
  platform: process.platform,
  info: () => ipcRenderer.invoke('desktop:info'),
  setSharing: (on) => ipcRenderer.invoke('desktop:share', !!on),
  copy: (text) => ipcRenderer.invoke('desktop:copy', String(text)),
  checkForUpdates: () => ipcRenderer.invoke('desktop:check-updates'),
  openDataFolder: () => ipcRenderer.invoke('desktop:open-data'),
  onInfo: (fn) => ipcRenderer.on('desktop:info', (_e, info) => fn(info)),
});
