'use strict';
// Renders build/logo.svg to build/icon.png (512 px) with Electron. Run:
//   xvfb-run -a node_modules/.bin/electron --no-sandbox --disable-gpu scripts/render-logo.cjs
// then build the .ico with scripts/make-ico.py.
const { app, BrowserWindow } = require('electron');
const fs = require('node:fs');
const path = require('node:path');
const size = 512;
app.whenReady().then(async () => {
  const svg = fs.readFileSync(path.join(__dirname, '..', 'build', 'logo.svg'), 'utf8');
  const win = new BrowserWindow({ show: false, width: size, height: size, transparent: true, frame: false, useContentSize: true, webPreferences: { offscreen: true } });
  const html = `<html><body style="margin:0;background:transparent"><img style="display:block;width:${size}px;height:${size}px" src="data:image/svg+xml;base64,${Buffer.from(svg).toString('base64')}"></body></html>`;
  await win.loadURL(`data:text/html;base64,${Buffer.from(html).toString('base64')}`);
  await new Promise((r) => setTimeout(r, 400));
  const img = await win.webContents.capturePage({ x: 0, y: 0, width: size, height: size });
  fs.writeFileSync(path.join(__dirname, '..', 'build', 'icon.png'), img.resize({ width: size, height: size, quality: 'best' }).toPNG());
  app.quit();
});
