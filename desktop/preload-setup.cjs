// Bridge between the setup window and the app (no Node in the page itself).
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('rootexSetup', {
  platform: process.platform,
  info: () => ipcRenderer.invoke('setup:info'),
  install: () => ipcRenderer.invoke('setup:install'),
  cancel: () => ipcRenderer.invoke('setup:cancel'),
  pick: () => ipcRenderer.invoke('setup:pick'),
  again: () => ipcRenderer.invoke('setup:again'),
  skip: () => ipcRenderer.invoke('setup:skip'),
  openExternal: (url) => ipcRenderer.invoke('setup:open', url),
  onProgress: (fn) => ipcRenderer.on('setup:progress', (_e, p) => fn(p)),
});
