'use strict';
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('loginApi', {
  info: () => ipcRenderer.invoke('login:info'),
  setUp: (name, password, repeat, key) => ipcRenderer.invoke('login:setup', String(name || ''), String(password || ''), String(repeat || ''), String(key || '')),
  signIn: (name, password) => ipcRenderer.invoke('login:signin', String(name || ''), String(password || '')),
  reset: (key, name, password, repeat) => ipcRenderer.invoke('login:reset', String(key || ''), String(name || ''), String(password || ''), String(repeat || '')),
  quit: () => ipcRenderer.invoke('login:quit'),
});
