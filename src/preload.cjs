'use strict';
const { contextBridge, ipcRenderer } = require('electron');

const call = (channel, ...args) => ipcRenderer.invoke(channel, ...args).then((r) => {
  if (!r || !r.ok) throw new Error((r && r.error) || 'Something went wrong.');
  return r.value;
});

contextBridge.exposeInMainWorld('brc', {
  getSettings: () => call('settings:get'),
  saveSettings: (s) => call('settings:save', s),
  addBank: (name, ledger) => call('bank:add', name, ledger),
  removeBank: (id) => call('bank:remove', id),
  testTally: (s) => call('tally:test', s),
  loadLedgers: (s) => call('tally:ledgers', s),
  today: () => call('app:today'),
  saveFilters: () => call('filters:save'),
  openFilters: () => call('filters:open'),
  applyFilters: () => call('filters:apply'),
  cancelFilters: () => call('filters:cancel'),
  utrTry: (narration, utr, labels, extra) => call('utr:try', narration, utr, labels, extra),
  diagVouchers: (day, voucherType) => call('diag:vouchers', day, voucherType),
  diagSave: (text) => call('diag:save', text),
  fixRead: (day, bank) => call('fix:read', day, bank),
  fixRun: (day, bank, numbers, company) => call('fix:run', day, bank, numbers, company),
  listDays: () => call('day:list'),
  openDay: (date) => call('day:open', date),
  openStatement: (date, bank) => call('statement:open', date, bank),
  check: (date, bank) => call('statement:check', date, bank),
  save: (date, bank) => call('result:save', date, bank),
  previewPost: (date, bank) => call('post:preview', date, bank),
  post: (date, bank, keys, backupConfirmed, expectSerial, expectLedgers, expectTypes, expectAmount) => call('post:run', date, bank, keys, backupConfirmed, expectSerial, expectLedgers, expectTypes, expectAmount),
  setNarrationAmount: (date, bank, value) => call('day:narrationAmount', date, bank, value),
  pickType: (date, bank, key, type) => call('day:pickType', date, bank, key, type),
  pickLedger: (date, bank, key, ledger) => call('day:pickLedger', date, bank, key, ledger),
  recoGet: (bank) => call('reco:get', bank),
  recoOpenStatement: (bank) => call('reco:openStatement', bank),
  recoRun: (bank, from, to) => call('reco:run', bank, from, to),
  recoSave: (bank) => call('reco:save', bank),
  who: () => call('session:who'),
  active: () => call('session:active'),
  signOut: () => call('session:signOut'),
  listUsers: () => call('users:list'),
  addUser: (name, password, repeat) => call('users:add', name, password, repeat),
  setUserPassword: (name, password, repeat) => call('users:password', name, password, repeat),
  removeUser: (name) => call('users:remove', name),
  multiGet: (bank) => call('multi:get', bank),
  multiOpen: (bank) => call('multi:open', bank),
  multiDrop: (bank) => call('multi:drop', bank),
  multiAdd: (bank, dates) => call('multi:add', bank, dates),
  multiCheck: (bank, dates) => call('multi:check', bank, dates),
  onSession: (fn) => { ipcRenderer.removeAllListeners('session'); ipcRenderer.on('session', (_e, p) => fn({ name: String((p && p.name) || '') })); },
  onProgress: (fn) => { ipcRenderer.removeAllListeners('progress'); ipcRenderer.on('progress', (_e, p) => fn({ phase: String(p.phase), done: Number(p.done) || 0, total: Number(p.total) || 0, label: String(p.label || '') })); }
});
