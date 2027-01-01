import { app } from 'electron';
import path from 'node:path';

/** All writable locations live under one folder. DOCLY_USER_DATA redirects it for development and tests. */
export function initPaths(): void {
  const custom = process.env['DOCLY_USER_DATA'];
  if (custom) app.setPath('userData', path.resolve(custom));
  app.setPath('sessionData', path.join(app.getPath('userData'), 'session'));
  app.setAppLogsPath(path.join(app.getPath('userData'), 'logs'));
}
const base = () => app.getAppPath();
export const paths = {
  ui: () => path.join(base(), 'dist/ui/browser'),
  preload: () => path.join(base(), 'dist/electron/preload.js'),
  engine: () => path.join(base(), 'dist/electron/engine.js'),
  wasm: () => path.join(base(), 'dist/electron'),
  vendor: () => (app.isPackaged ? path.join(process.resourcesPath, 'vendor') : path.join(base(), 'vendor')),
  fonts: () => (app.isPackaged ? path.join(process.resourcesPath, 'fonts') : path.join(base(), 'resources/fonts')),
  icon: () => { const file = process.platform === 'win32' ? 'docly.ico' : 'icons/512x512.png'; return app.isPackaged ? path.join(process.resourcesPath, file) : path.join(base(), 'dist', file); },
  licenses: () => (app.isPackaged ? path.join(process.resourcesPath, 'THIRD_PARTY_NOTICES.txt') : path.join(base(), 'THIRD_PARTY_NOTICES.txt')),
  temp: () => path.join(app.getPath('userData'), 'temp'),
  log: () => path.join(app.getPath('logs'), 'docly.log'),
  model: () => path.join(app.getPath('userData'), 'models', 'isnet-general-use.onnx'),
  data: (name: string) => path.join(app.getPath('userData'), name),
};
