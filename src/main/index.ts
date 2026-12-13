import { app, BrowserWindow, nativeTheme, powerMonitor, screen, type IpcMainInvokeEvent } from 'electron';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { registerIpc } from './ipc';

const rendererFile = path.join(__dirname, '../renderer/index.html');
const devServer = app.isPackaged ? undefined : URL.parse(process.env.ELECTRON_RENDERER_URL ?? '');
const development = devServer?.protocol === 'http:' && devServer.hostname === '127.0.0.1'
  && !devServer.username && !devServer.password;
const rendererUrl = development ? new URL('/index.html', devServer) : pathToFileURL(rendererFile);
rendererUrl.searchParams.set('platform', process.platform);

// Packaged apps use the OS icon. In development the executable belongs to Electron.
const developmentIcon = app.isPackaged ? undefined : path.join(app.getAppPath(), 'build', 'icon.png');

app.setName('Skills Father');
if (process.platform === 'win32') app.setAppUserModelId('app.skillsfather.desktop');

let mainWindow: BrowserWindow | null = null;

function isRendererUrl(value: string) {
  const url = URL.parse(value);
  return url?.protocol === rendererUrl.protocol && url.host === rendererUrl.host && url.pathname === rendererUrl.pathname;
}

function isTrusted(event: IpcMainInvokeEvent) {
  const frame = event.senderFrame;
  return !!frame && frame === event.sender.mainFrame && event.sender === mainWindow?.webContents && isRendererUrl(frame.url);
}

function createWindow(onClosed: () => void) {
  const workArea = screen.getDisplayNearestPoint(screen.getCursorScreenPoint()).workAreaSize;
  const width = Math.min(1440, workArea.width - 32);
  const height = Math.min(1000, workArea.height - 32);
  const window = new BrowserWindow({
    width,
    height,
    minWidth: Math.min(620, width),
    minHeight: Math.min(440, height),
    backgroundColor: nativeTheme.shouldUseDarkColors ? '#131317' : '#fbfaf7',
    ...(developmentIcon && process.platform !== 'darwin' && { icon: developmentIcon }),
    title: 'Skills Father',
    titleBarStyle: process.platform === 'darwin' ? 'hiddenInset' : 'default',
    ...(process.platform === 'darwin' ? { trafficLightPosition: { x: 16, y: 19 } } : {}),
    show: false,
    webPreferences: {
      preload: path.join(__dirname, '../preload/index.js'),
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
    },
  });
  mainWindow = window;
  window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  window.webContents.on('will-navigate', (event) => {
    if (!isRendererUrl(event.url)) event.preventDefault();
  });
  window.on('closed', () => {
    mainWindow = null;
    onClosed();
  });
  window.once('ready-to-show', () => window.show());
  void window.loadURL(rendererUrl.href).catch((error) => {
    if (!window.isDestroyed()) console.error('Failed to load Skills Father', error);
  });
}

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  void app.whenReady().then(() => {
    if (developmentIcon) app.dock?.setIcon(developmentIcon);
    const ipc = registerIpc(isTrusted, scheduleSync);
    const openWindow = () => createWindow(ipc.closeWindow);
    openWindow();
    let nextSync: NodeJS.Timeout | undefined;
    function scheduleSync(delay: number) {
      clearTimeout(nextSync);
      nextSync = setTimeout(syncLibrary, delay).unref();
    }
    const syncLibrary = async () => {
      clearTimeout(nextSync);
      nextSync = undefined;
      scheduleSync(await ipc.tickBackup());
    };
    void syncLibrary();
    // A sleeping computer can miss a deadline. Only reschedule an idle timer.
    powerMonitor.on('resume', () => {
      if (nextSync) void syncLibrary();
    });

    app.on('activate', () => {
      if (!mainWindow) openWindow();
    });

    app.on('second-instance', () => {
      if (mainWindow) {
        if (mainWindow.isMinimized()) mainWindow.restore();
        mainWindow.focus();
      } else {
        openWindow();
      }
    });
  });
}

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});
