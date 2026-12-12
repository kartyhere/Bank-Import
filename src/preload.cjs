'use strict';
const { contextBridge, ipcRenderer } = require('electron');

const call = (channel, ...args) => ipcRenderer.invoke(channel, ...args).then((r) => {
  if (!r || !r.ok) throw new Error((r && r.error) || 'Something went wrong.');
  return r.value;
});

contextBridge.exposeInMainWorld('brc', {
  getSettings: () => call('settings:get'),
  saveSettings: (s) => call('settings:save', s),
  testTally: (s) => call('tally:test', s),
  loadLedgers: (s) => call('tally:ledgers', s),
  openStatement: (bank) => call('statement:open', bank),
  check: () => call('statement:check'),
  save: () => call('result:save')
});
