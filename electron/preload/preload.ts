import { contextBridge, ipcRenderer, webUtils } from 'electron';
import type { DoclyApi, FileInfo, Job, ModelInfo } from '../../shared/contracts';

const call = (channel: string) => (...args: unknown[]) => ipcRenderer.invoke(channel, ...args);
function listen<T>(channel: string) {
  return (listener: (value: T) => void) => {
    const handler = (_e: unknown, value: T) => listener(value);
    ipcRenderer.on(channel, handler);
    return () => { ipcRenderer.removeListener(channel, handler); };
  };
}
const api = {
  platform: process.platform,
  pickFiles: call('pick-files'), pickFolder: call('pick-folder'), pickSavePath: call('pick-save'),
  registerDropped: (files: File[]) => ipcRenderer.invoke('register-dropped', files.map((f) => webUtils.getPathForFile(f))),
  openPdf: call('open-pdf'), pageText: call('page-text'), makeSignature: call('make-signature'), getSignatures: call('get-signatures'), keepsSignatures: call('keeps-signatures'), setSignatures: call('set-signatures'),
  getQrCodes: call('get-qr-codes'), setQrCodes: call('set-qr-codes'), makeLogo: call('make-logo'),
  cutOut: call('cut-out'), splitLogo: call('split-logo'), modelInfo: call('model-info'), downloadModel: call('download-model'), cancelModel: call('cancel-model'), removeModel: call('remove-model'), onModel: listen<ModelInfo>('model'),
  submit: call('submit'), cancel: call('cancel'), retry: call('retry'),
  onJob: listen<Job>('job'), onOpenFiles: listen<FileInfo[]>('open-files'),
  getSettings: call('get-settings'), setSettings: call('set-settings'), onTheme: listen<boolean>('theme'), isDark: call('is-dark'), setUnsaved: call('set-unsaved'),
  getRecents: call('get-recents'), clearRecents: call('clear-recents'), openPath: call('open-path'), showInFolder: call('show-in-folder'),
  appInfo: call('app-info'), clearTemp: call('clear-temp'), openLogs: call('open-logs'), openLicenses: call('open-licenses'),
} as unknown as DoclyApi;
contextBridge.exposeInMainWorld('docly', api);
