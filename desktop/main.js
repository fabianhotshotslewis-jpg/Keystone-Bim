// KRONOS BIM — Windows app. Serves the web app from a private app:// address (so saved projects stay in
// this app's own storage) and checks GitHub for a newer version each time it starts.
const { app, BrowserWindow, protocol, net, shell, Menu, dialog } = require('electron');
const path = require('path'), { pathToFileURL } = require('url');
const updater = require('./updater.js');

protocol.registerSchemesAsPrivileged([{ scheme: 'app', privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true, stream: true } }]);
const bundledDir = path.join(__dirname, 'app');
let root = null, win = null;

// Projects are kept in the folder made under the app's first name. It must not change, and nor must the app://keystone address below.
app.setPath('userData', path.join(app.getPath('appData'), 'KEYSTONE BIM'));

if (!app.requestSingleInstanceLock()) app.quit();
app.on('second-instance', () => { if (win) { if (win.isMinimized()) win.restore(); win.focus() } });

function serve() {
  protocol.handle('app', req => {
    const u = new URL(req.url); let p = decodeURIComponent(u.pathname); if (p === '/' || !p) p = '/index.html';
    const file = path.normalize(path.join(root.dir, p));
    if (!file.startsWith(path.normalize(root.dir))) return new Response('Not found', { status: 404 });
    return net.fetch(pathToFileURL(file).toString());
  });
}

function createWindow() {
  win = new BrowserWindow({ width: 1440, height: 900, minWidth: 900, minHeight: 600, title: 'KRONOS BIM', backgroundColor: '#0d1320', icon: path.join(bundledDir, 'icons', 'icon.ico'), show: false, webPreferences: { contextIsolation: true, sandbox: true } });
  win.maximize(); win.once('ready-to-show', () => win.show());
  win.webContents.setWindowOpenHandler(({ url }) => { if (/^https?:/.test(url)) shell.openExternal(url); return { action: 'deny' } });
  win.webContents.on('will-navigate', (e, url) => { if (!url.startsWith('app://')) { e.preventDefault(); if (/^https?:/.test(url)) shell.openExternal(url) } });
  win.loadURL('app://keystone/index.html');
}

function menu() {
  Menu.setApplicationMenu(Menu.buildFromTemplate([
    { label: 'File', submenu: [{ role: 'reload', label: 'Reload' }, { type: 'separator' }, { role: 'quit', label: 'Exit' }] },
    { label: 'View', submenu: [{ role: 'zoomIn' }, { role: 'zoomOut' }, { role: 'resetZoom' }, { type: 'separator' }, { role: 'togglefullscreen' }, { role: 'toggleDevTools', label: 'Developer tools' }] },
    { label: 'Help', submenu: [
      { label: 'Check for updates now', click: () => check(true) },
      { label: 'Go back to the built-in version', click: async () => { const r = await dialog.showMessageBox(win, { type: 'question', buttons: ['Go back', 'Cancel'], message: 'Remove the downloaded update and use the version that came with the installer? Your projects are not affected.' }); if (r.response === 0) { updater.clearCache(app.getPath('userData')); app.relaunch(); app.exit(0) } } },
      { label: 'About KRONOS BIM', click: () => dialog.showMessageBox(win, { message: 'KRONOS BIM', detail: 'App ' + app.getVersion() + (root.meta ? '\nDesign studio version ' + root.meta.commit.slice(0, 7) + ' (downloaded ' + new Date(root.meta.at).toLocaleString() + ')' : '\nDesign studio: built-in version') }) }] }
  ]));
}

let checking = false;
async function check(manual) {
  if (checking) return; checking = true;
  const r = await updater.checkForUpdate((u, o) => net.fetch(u, o), app.getPath('userData'), bundledDir, app.getVersion(), root);
  checking = false;
  if (r.updated) {
    const a = await dialog.showMessageBox(win, { type: 'info', buttons: ['Restart now', 'Later'], defaultId: 0, message: 'KRONOS has been updated', detail: 'Restart to use the new version. Your projects are kept.' });
    if (a.response === 0) { app.relaunch(); app.exit(0) }
  } else if (manual) dialog.showMessageBox(win, { type: r.error ? 'warning' : 'info', message: r.error ? 'Could not check for updates' : 'KRONOS is up to date', detail: r.error || '' });
}

app.whenReady().then(() => {
  root = updater.pickRoot(app.getPath('userData'), bundledDir, app.getVersion());
  serve(); menu(); createWindow();
  setTimeout(() => check(false), 4000);
});
app.on('window-all-closed', () => app.quit());
