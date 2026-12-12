'use strict';
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('licenseApi', {
  info: () => ipcRenderer.invoke('license:info'),
  activate: (key) => ipcRenderer.invoke('license:activate', String(key || '')),
  copyDevice: () => ipcRenderer.invoke('license:copy-device'),
  quit: () => ipcRenderer.invoke('license:quit'),
});
