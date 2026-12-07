'use strict';

const { app, BrowserWindow, Menu, Tray, nativeImage, ipcMain, screen, powerMonitor, dialog, session, clipboard } = require('electron');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const crypto = require('node:crypto');
const fs = require('node:fs');
const { LanService } = require('./network');
const { Store } = require('./store');
const { UpdateService } = require('./updates');
const { validateName, normalizeCode, validateMessage } = require('./protocol');

app.setName('Nudge');
let mainWindow, tray, service, store;
let updates;
let quitting = false;
let warning = '';
let queue = [];
let activeNote = null;
let overlays = [];
let showing = false;
const receiptInFlight = new Set();
const mainFile = path.join(__dirname, 'renderer', 'index.html');
const overlayFile = path.join(__dirname, 'renderer', 'overlay.html');

if (!app.requestSingleInstanceLock()) app.quit();
else {
  app.on('second-instance', () => openMain());
  app.whenReady().then(start).catch(err => {
    dialog.showErrorBox('Nudge could not start', err.message);
    app.quit();
  });
}

function state() {
  return { settings: store.data.settings, history: store.data.history, peers: service.getPeers(), addresses: service.getAddresses(), warning, version: app.getVersion(), updates: updates?.getState(), platform: process.platform, launchSupported: ['darwin', 'win32'].includes(process.platform), networkReady: !!service.port };
}

function publish() {
  if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send('nudge:state', state());
  updateTray();
}

function secureWindow(win) {
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  win.webContents.on('will-navigate', event => event.preventDefault());
  win.webContents.on('will-attach-webview', event => event.preventDefault());
}

function openMain() {
  if (mainWindow && !mainWindow.isDestroyed()) {
    if (mainWindow.isMinimized()) mainWindow.restore();
    mainWindow.show(); mainWindow.focus();
    if (process.platform === 'darwin') app.dock.show();
    return;
  }
  mainWindow = new BrowserWindow({
    width: 1200, height: 890, minWidth: 890, minHeight: 700,
    title: 'Nudge', backgroundColor: '#ffffff',
    titleBarStyle: process.platform === 'darwin' ? 'hiddenInset' : 'default',
    trafficLightPosition: { x: 22, y: 22 },
    icon: path.join(__dirname, '..', 'assets', 'icon.png'),
    show: false,
    webPreferences: { preload: path.join(__dirname, 'preload.js'), nodeIntegration: false, contextIsolation: true, sandbox: true }
  });
  secureWindow(mainWindow);
  mainWindow.loadFile(mainFile);
  mainWindow.once('ready-to-show', () => { mainWindow.show(); if (process.platform === 'darwin') app.dock.show(); });
  mainWindow.on('close', event => {
    if (!quitting && tray) {
      event.preventDefault(); mainWindow.hide();
      if (process.platform === 'darwin') app.dock.hide();
    }
  });
  mainWindow.on('closed', () => { mainWindow = null; });
}

function updateTray() {
  if (!tray) return;
  const enabled = store.data.settings.enabled;
  const update = updates?.getState();
  const updateLabel = ({ available: 'Download Nudge update', downloaded: 'Restart & update Nudge', checking: 'Checking for updates…', downloading: `Downloading update… ${update?.percent || 0}%`, installing: 'Installing update…' })[update?.phase] || 'Check for updates';
  tray.setToolTip(`Nudge · ${enabled ? 'Ready to receive messages' : 'Receiving paused'}`);
  tray.setContextMenu(Menu.buildFromTemplate([
    { label: 'Open Nudge', click: openMain },
    { label: `${service.getPeers().length} household computer${service.getPeers().length === 1 ? '' : 's'} online`, enabled: false },
    { type: 'separator' },
    { label: 'Receive messages', type: 'checkbox', checked: enabled, click: item => { store.settings({ enabled: item.checked }); service.update({ enabled: item.checked }); publish(); } },
    { label: 'Preview reminder', click: () => enqueuePreview() },
    { label: updateLabel, enabled: !['checking', 'downloading', 'installing'].includes(update?.phase), click: () => { openMain(); updates.action().catch(() => {}); } },
    { type: 'separator' },
    { label: 'Quit Nudge', click: () => { quitting = true; app.quit(); } }
  ]));
}

function register(channel, allowed, fn) {
  ipcMain.handle(channel, async (event, ...args) => {
    try {
      const expected = allowed === 'main' ? mainFile : overlayFile;
      if (event.senderFrame !== event.sender.mainFrame || event.senderFrame.url !== pathToFileURL(expected).href) throw new Error('Untrusted window.');
      return { ok: true, value: await fn(...args) };
    } catch (err) { return { ok: false, error: err.message }; }
  });
}

function installIPC() {
  register('nudge:get-state', 'main', () => state());
  register('nudge:update', 'main', () => updates.action());
  register('nudge:hide', 'main', () => {
    // Without a tray, keep the normal taskbar/dock entry available.
    if (tray) { mainWindow.hide(); if (process.platform === 'darwin') app.dock.hide(); }
    else mainWindow.minimize();
  });
  register('nudge:settings', 'main', patch => {
    if (!patch || typeof patch !== 'object') throw new Error('Invalid settings.');
    const next = {};
    if ('name' in patch) next.name = validateName(patch.name);
    if ('code' in patch) { normalizeCode(patch.code); next.code = patch.code.trim().toUpperCase(); }
    for (const field of ['sound', 'launchAtLogin', 'enabled', 'onboarded']) {
      if (field in patch) { if (typeof patch[field] !== 'boolean') throw new Error('Invalid setting.'); next[field] = patch[field]; }
    }
    if ('launchAtLogin' in next) {
      if (!['darwin', 'win32'].includes(process.platform)) next.launchAtLogin = false;
      else if (next.launchAtLogin && !app.isPackaged) throw new Error('Install a packaged copy of Nudge before turning on Open at login.');
      else {
        app.setLoginItemSettings({ openAtLogin: next.launchAtLogin, ...(process.platform === 'win32' ? { args: ['--hidden'] } : {}) });
        if (next.launchAtLogin && process.platform === 'darwin') {
          const login = app.getLoginItemSettings();
          if (!login.openAtLogin) throw new Error('macOS could not enable Open at login. Add Nudge in System Settings → General → Login Items, or use a signed build.');
        }
      }
    }
    const codeChanged = next.code && normalizeCode(next.code) !== normalizeCode(store.data.settings.code);
    store.settings(next);
    service.update({ name: next.name, enabled: next.enabled, ...(codeChanged ? { code: next.code } : {}) });
    warning = '';
    publish();
    return state();
  });
  register('nudge:refresh', 'main', () => { service.announce(); return state(); });
  register('nudge:copy-code', 'main', code => { normalizeCode(code); clipboard.writeText(code.trim().toUpperCase()); });
  register('nudge:connect', 'main', async address => { const peer = await service.connect(address); publish(); return peer; });
  register('nudge:send', 'main', async ({ peerId, text } = {}) => {
    const cleaned = validateMessage(text);
    const peer = service.peers.get(peerId);
    if (!peer) throw new Error('Choose an online computer first.');
    const id = crypto.randomUUID();
    store.add({ id, text: cleaned, peerId, peerName: peer.name, direction: 'outgoing', status: 'sending', createdAt: new Date().toISOString() });
    publish();
    try {
      await service.send(peerId, cleaned, id);
      const message = store.data.history.find(m => m.id === id);
      if (message?.status !== 'dismissed') store.updateMessage(id, { status: 'delivered' });
      publish();
      return { id };
    } catch (err) {
      store.updateMessage(id, { status: 'failed' }); publish(); throw err;
    }
  });
  register('nudge:preview', 'main', text => enqueuePreview(text));
  register('nudge:clear', 'main', () => { store.clear(); publish(); });
  register('nudge:dismiss', 'overlay', () => dismissNote());
}

function enqueuePreview(text) {
  if (activeNote || queue.length) throw new Error('Dismiss the current note before previewing another.');
  queue.push({ id: crypto.randomUUID(), preview: true, peerName: store.data.settings.name, text: text?.trim() ? validateMessage(text) : 'Time to wrap up.\nPlease turn off your computer and get ready for bed.' });
  showNext().catch(handleOverlayError);
}

function handleOverlayError(err) {
  warning = `A note is waiting. Nudge could not open its overlay: ${err.message}`;
  const missed = activeNote;
  for (const win of overlays) if (!win.isDestroyed()) win.destroy();
  overlays = []; activeNote = null; showing = false;
  if (missed && !missed.preview) queue.unshift(missed);
  openMain(); publish();
}

async function showNext() {
  if (showing || activeNote || !queue.length) return;
  showing = true;
  activeNote = queue.shift();
  const displays = screen.getAllDisplays();
  const note = activeNote;
  await Promise.all(displays.map(async display => {
    const win = new BrowserWindow({
      ...display.bounds, show: false, frame: false, transparent: true, resizable: false,
      movable: false, skipTaskbar: true, alwaysOnTop: true, hasShadow: false,
      backgroundColor: '#00000000',
      ...(process.platform === 'darwin' ? { vibrancy: 'under-window', visualEffectState: 'active' } : {}),
      ...(process.platform === 'win32' ? { backgroundMaterial: 'acrylic' } : {}),
      webPreferences: { preload: path.join(__dirname, 'overlay-preload.js'), nodeIntegration: false, contextIsolation: true, sandbox: true, backgroundThrottling: false, autoplayPolicy: 'no-user-gesture-required' }
    });
    overlays.push(win);
    secureWindow(win);
    win.setAlwaysOnTop(true, 'screen-saver');
    win.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
    win.on('close', event => { if (!quitting && activeNote) { event.preventDefault(); dismissNote(); } });
    await win.loadFile(overlayFile);
    if (win.isDestroyed() || activeNote !== note) return;
    win.webContents.send('nudge:note', { text: note.text, peerName: note.peerName, preview: !!note.preview, sound: store.data.settings.sound, platform: process.platform, playSound: display.id === screen.getPrimaryDisplay().id });
    win.show();
    win.focus();
  }));
  showing = false;
  if (!activeNote && queue.length) showNext().catch(handleOverlayError);
}

function dismissNote() {
  if (!activeNote) return;
  const note = activeNote;
  activeNote = null;
  for (const win of overlays) if (!win.isDestroyed()) win.destroy();
  overlays = [];
  if (!note.preview) {
    store.updateMessage(note.id, { status: 'dismissed', receiptPending: true, dismissedAt: new Date().toISOString() }, note.peerId);
    flushReceipts(); publish();
  }
  setTimeout(() => showNext().catch(handleOverlayError), 350);
}

function flushReceipts() {
  for (const note of store.data.history.filter(m => m.direction === 'incoming' && m.receiptPending)) {
    if (receiptInFlight.has(note.id) || !service.peers.has(note.peerId)) continue;
    receiptInFlight.add(note.id);
    service.receipt(note.peerId, note.id).then(() => store.updateMessage(note.id, { receiptPending: false }, note.peerId)).catch(() => {}).finally(() => receiptInFlight.delete(note.id));
  }
}

async function start() {
  session.defaultSession.setPermissionRequestHandler((_wc, _permission, callback) => callback(false));
  store = new Store(app.getPath('userData'));
  updates = new UpdateService({
    isPackaged: app.isPackaged,
    feedConfigured: fs.existsSync(path.join(process.resourcesPath, 'app-update.yml')),
    getUpdater: () => require('electron-updater').autoUpdater,
    beforeInstall: () => { store.save(); quitting = true; },
    installFailed: () => { quitting = false; }
  });
  updates.on('change', publish);
  service = new LanService(store.data.settings);
  for (const message of store.data.history) {
    if (message.direction === 'incoming') service.messages.set(`${message.peerId}:${message.id}`, Date.now());
    if (message.direction === 'outgoing' && message.status === 'sending') message.status = 'failed';
  }
  queue = store.data.history.filter(m => m.direction === 'incoming' && m.status === 'delivered').reverse();
  service.on('peers', () => { publish(); flushReceipts(); });
  service.on('warning', message => { warning = message; publish(); });
  service.on('message', message => {
    if (queue.length >= 20) throw new Error('Too many waiting notes.');
    store.add(message); queue.push(message); publish();
    showNext().catch(handleOverlayError);
  });
  service.on('receipt', ({ id, peerId }) => { store.updateMessage(id, { status: 'dismissed', dismissedAt: new Date().toISOString() }, peerId); publish(); });
  await service.start();
  installIPC();
  try {
    const icon = nativeImage.createFromPath(path.join(__dirname, '..', 'assets', process.platform === 'darwin' ? 'trayTemplate.png' : 'icon.png')).resize({ width: 22, height: 22 });
    if (process.platform === 'darwin') icon.setTemplateImage(true);
    tray = new Tray(icon);
    tray.on('double-click', openMain);
    tray.on('click', () => { if (process.platform === 'darwin') openMain(); });
    updateTray();
  } catch { warning = 'The system tray is unavailable. Minimize Nudge to keep receiving notes.'; }
  Menu.setApplicationMenu(Menu.buildFromTemplate([
    ...(process.platform === 'darwin' ? [{ label: 'Nudge', submenu: [{ role: 'about' }, { type: 'separator' }, { role: 'hide' }, { role: 'hideOthers' }, { role: 'unhide' }, { type: 'separator' }, { role: 'quit' }] }] : []),
    { label: 'File', submenu: [{ label: 'Open Nudge', accelerator: 'CmdOrCtrl+N', click: openMain }, { label: 'Hide to tray', click: () => { if (tray) mainWindow?.hide(); else mainWindow?.minimize(); } }, { role: 'quit' }] },
    { role: 'editMenu' }, { role: 'windowMenu' }
  ]));
  powerMonitor.on('resume', () => { service.announce(); publish(); });
  setInterval(flushReceipts, 10000).unref();
  setTimeout(() => updates.check().catch(() => {}), 20_000).unref();
  setInterval(() => updates.check().catch(() => {}), 6 * 60 * 60 * 1000).unref();
  const launchedAtLogin = process.platform === 'darwin' && app.getLoginItemSettings().wasOpenedAtLogin;
  if ((!process.argv.includes('--hidden') && !launchedAtLogin) || !store.data.settings.onboarded || !tray) openMain();
  else if (process.platform === 'darwin') app.dock.hide();
  if (queue.length) showNext().catch(handleOverlayError);
  app.on('activate', openMain);
}

app.on('window-all-closed', () => { /* The receiver lives in the tray. */ });
app.on('before-quit', () => { quitting = true; service?.stop().catch(() => {}); });
