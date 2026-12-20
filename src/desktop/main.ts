import { app, BrowserWindow, Menu, dialog, shell, type MenuItemConstructorOptions } from 'electron';
import { startEmulatorApp, type AppOptions, type RunningApp } from '../app.ts';

const DEFAULTS: AppOptions = {
  model: process.env.PRINTER_MODEL ?? 'TM-m30III',
  serial: process.env.PRINTER_SERIAL ?? 'X6ZE000001',
  tcpPort: 9100,
  httpPort: Number(process.env.HTTP_PORT ?? 8080),
  httpPortFallback: true,
  address: process.env.PRINTER_ADDRESS,
  verbose: process.env.VERBOSE === '1',
  echo: !app.isPackaged,
};

let running: RunningApp | undefined;
let window: BrowserWindow | undefined;
let verbose = DEFAULTS.verbose ?? false;

const startPrinter = () => startEmulatorApp({ ...DEFAULTS, verbose });
const viewerUrl = () => `http://localhost:${running!.httpPort}`;

async function restartPrinter(): Promise<void> {
  await running?.stop();
  running = await startPrinter();
  await window?.loadURL(viewerUrl());
}

function buildMenu(): void {
  const isMac = process.platform === 'darwin';
  const template: MenuItemConstructorOptions[] = [
    ...(isMac ? [{ role: 'appMenu' as const }] : []),
    {
      label: 'Printer',
      submenu: [
        { label: 'Open Viewer in Browser', click: () => void shell.openExternal(viewerUrl()) },
        {
          label: 'Clear Receipts',
          accelerator: 'CmdOrCtrl+K',
          click: () => void fetch(`${viewerUrl()}/api/receipts`, { method: 'DELETE' }),
        },
        { type: 'separator' },
        {
          label: 'Verbose Logging',
          type: 'checkbox',
          checked: verbose,
          click: (item) => {
            verbose = item.checked;
            void restartPrinter();
          },
        },
        { type: 'separator' },
        isMac ? { role: 'close' } : { role: 'quit' },
      ],
    },
    { role: 'editMenu' },
    { role: 'viewMenu' },
    { role: 'windowMenu' },
  ];
  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}

function createWindow(): void {
  window = new BrowserWindow({
    width: 1100,
    height: 820,
    minWidth: 760,
    minHeight: 500,
    title: `ESC/POS Printer Emulator — ${DEFAULTS.model}`,
    backgroundColor: '#2b2d31',
    webPreferences: { contextIsolation: true, sandbox: true, backgroundThrottling: false },
  });
  window.webContents.setWindowOpenHandler(({ url }) => {
    void shell.openExternal(url);
    return { action: 'deny' };
  });
  window.on('page-title-updated', (e) => e.preventDefault());
  window.on('closed', () => (window = undefined));
  void window.loadURL(viewerUrl());
}

if (!app.requestSingleInstanceLock()) {
  // The emulator owns fixed ports (TCP 9100, UDP 3289), so only one instance can run.
  app.quit();
} else {
  app.on('second-instance', () => {
    if (!window) return;
    if (window.isMinimized()) window.restore();
    window.focus();
  });

  app.whenReady().then(async () => {
    try {
      running = await startPrinter();
    } catch (e) {
      const err = e as NodeJS.ErrnoException;
      dialog.showErrorBox(
        'Printer emulator could not start',
        err.code === 'EADDRINUSE'
          ? `${err.message}\n\nTCP 9100 or UDP 3289 is already in use. Stop other printer emulators or printer services and try again.`
          : err.message,
      );
      app.quit();
      return;
    }
    buildMenu();
    createWindow();
    app.on('activate', () => {
      if (!window) createWindow();
    });
  });

  app.on('window-all-closed', () => app.quit());

  let stopping = false;
  app.on('before-quit', (e) => {
    if (!running || stopping) return;
    e.preventDefault();
    stopping = true;
    void running.stop().finally(() => app.quit());
  });
}
