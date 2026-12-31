import { BrowserWindow, nativeTheme, screen, shell } from 'electron';
import { readFileSync, writeFileSync } from 'node:fs';
import { paths } from './paths';

interface Saved { x?: number; y?: number; width: number; height: number; maximized?: boolean }
const windows = process.platform === 'win32';
// Windows draws its Mica material behind the interface. Elsewhere the window needs a colour of its own.
const backdrop = () => (nativeTheme.shouldUseDarkColors ? '#1b1b24' : '#eff0f8');
const overlay = () => ({ color: windows ? '#00000000' : backdrop(), symbolColor: nativeTheme.shouldUseDarkColors ? '#e8e8f0' : '#20202a', height: 44 });

function restore(): Saved {
  const fallback = { width: 1240, height: 820 };
  try {
    const s = JSON.parse(readFileSync(paths.data('window.json'), 'utf8')) as Saved;
    if (!(s.width >= 900 && s.height >= 600)) return fallback;
    // The screen it was on may be gone.
    const visible = screen.getAllDisplays().some(({ workArea: a }) => s.x !== undefined && s.y !== undefined && s.x + 100 < a.x + a.width && s.x + s.width - 100 > a.x && s.y >= a.y - 10 && s.y + 50 < a.y + a.height);
    return visible ? s : { width: s.width, height: s.height, maximized: s.maximized };
  } catch { return fallback; }
}

export function createWindow(): BrowserWindow {
  const saved = restore();
  const win = new BrowserWindow({
    width: saved.width, height: saved.height, x: saved.x, y: saved.y, minWidth: 900, minHeight: 600, show: false,
    title: 'Docly', icon: paths.icon(), titleBarStyle: 'hidden', titleBarOverlay: overlay(), ...(windows ? { backgroundMaterial: 'mica' as const } : { backgroundColor: backdrop() }),
    webPreferences: { preload: paths.preload(), sandbox: true, contextIsolation: true, nodeIntegration: false, spellcheck: false },
  });
  win.setMenu(null);
  if (saved.maximized) win.maximize();
  win.once('ready-to-show', () => win.show());
  win.on('close', () => {
    try { writeFileSync(paths.data('window.json'), JSON.stringify({ ...win.getNormalBounds(), maximized: win.isMaximized() })); } catch { /* not essential */ }
  });
  // The window only ever shows Docly itself.
  win.webContents.on('will-navigate', (e) => e.preventDefault());
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  win.webContents.session.setPermissionRequestHandler((_w, _p, done) => done(false));
  win.webContents.session.setPermissionCheckHandler(() => false);
  nativeTheme.on('updated', () => {
    if (win.isDestroyed()) return;
    win.setTitleBarOverlay(overlay());
    if (!windows) win.setBackgroundColor(backdrop());
    win.webContents.send('theme', nativeTheme.shouldUseDarkColors);
  });
  void win.loadURL('docly://app/index.html');
  return win;
}
export { shell };
