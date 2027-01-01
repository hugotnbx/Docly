// A plain browser window for the tests: the Chromium that comes with Electron, without anything of Docly's desktop version.
const { app, BrowserWindow } = require('electron');
// Beside the screen, so that the tests and the person at the computer do not get in each other's way.
app.commandLine.appendSwitch('disable-features', 'CalculateNativeWinOcclusion');
app.setPath('userData', process.env.DOCLY_PROFILE);
app.whenReady().then(() => {
  const win = new BrowserWindow({ x: -5000, y: 0, width: 412, height: 860, useContentSize: true, show: false, webPreferences: { sandbox: true, contextIsolation: true, backgroundThrottling: false } });
  win.showInactive(); win.loadURL('about:blank');
});
app.on('window-all-closed', () => app.quit());
