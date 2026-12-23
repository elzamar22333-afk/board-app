const { app, BrowserWindow, dialog, ipcMain } = require('electron');
const path = require('path');
const http = require('http');
const { spawn } = require('child_process');

const PORT = Number(process.env.PORT || 3000);
let serverProc = null;
let win = null;
let quitting = false;

function resolveServerScript() {
  return app.isPackaged
    ? path.join(process.resourcesPath, 'server', 'index.js')
    : path.join(__dirname, '..', 'server', 'index.js');
}

function isServerReady() {
  return new Promise((resolve) => {
    const req = http.get({ hostname: '127.0.0.1', port: PORT, path: '/api/info', timeout: 700 }, (res) => {
      res.resume();
      resolve(res.statusCode === 200);
    });
    req.on('error', () => resolve(false));
    req.on('timeout', () => { req.destroy(); resolve(false); });
  });
}

async function waitForServer(timeoutMs = 12000) {
  const started = Date.now();
  while (Date.now() - started < timeoutMs) {
    if (serverProc && serverProc.exitCode !== null) {
      throw new Error(`Server process exited (${serverProc.exitCode}).`);
    }
    if (await isServerReady()) return;
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
  throw new Error('The local board server did not become ready in time.');
}

async function startServer() {
  // Reuse a running local board server instead of spawning a second copy.
  if (await isServerReady()) return;

  const serverScript = resolveServerScript();
  serverProc = spawn(process.execPath, [serverScript], {
    env: {
      ...process.env,
      PORT: String(PORT),
      ELECTRON_RUN_AS_NODE: '1',
      NODE_PATH: path.join(app.getAppPath(), 'node_modules')
    },
    stdio: 'ignore',
    windowsHide: true
  });

  serverProc.on('error', (error) => {
    if (!quitting) dialog.showErrorBox('Pure Lecture Board', `تعذر تشغيل خادم السبورة:\n${error.message}`);
  });
  await waitForServer();
}

function createWindow() {
  win = new BrowserWindow({
    fullscreen: true,
    frame: false,
    autoHideMenuBar: true,
    backgroundColor: '#ffffff',
    webPreferences: {
      nodeIntegration: false,
      contextIsolation: true,
      sandbox: true,
      preload: path.join(__dirname, 'preload.js')
    }
  });
  win.on('restore', () => {
    if (win && !win.isDestroyed()) setTimeout(() => {
      if (win && !win.isDestroyed()) win.setFullScreen(true);
    }, 180);
  });
  win.loadURL(`http://127.0.0.1:${PORT}/?role=view`);
}

ipcMain.on('plb-window-minimize', () => {
  if (!win || win.isDestroyed()) return;
  // Leave exclusive fullscreen before minimizing; restore returns to fullscreen.
  win.setFullScreen(false);
  setTimeout(() => {
    if (win && !win.isDestroyed()) win.minimize();
  }, 80);
});

app.whenReady().then(async () => {
  try {
    await startServer();
    createWindow();
  } catch (error) {
    dialog.showErrorBox('Pure Lecture Board', `فشل بدء التطبيق:\n${error.message}`);
    app.quit();
  }
});

app.on('before-quit', () => {
  quitting = true;
  if (serverProc && !serverProc.killed) serverProc.kill();
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});
