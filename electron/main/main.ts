import { app, BrowserWindow, dialog, ipcMain, nativeTheme, session, shell, type IpcMainInvokeEvent, type OpenDialogOptions } from 'electron';
import { mkdirSync, readdirSync } from 'node:fs';
import { readdir, rm, stat } from 'node:fs/promises';
import path from 'node:path';
import { DRAWING_EXTENSIONS, IMAGE_EXTENSIONS, OFFICE_EXTENSIONS, extensionOf, isPngData, type Annotation, type FileInfo, type FileKind, type JobRequest, type Logo, type LogoDetail, type PageText, type QrCode, type Reply, type PdfInfo, type Settings, type Signature, type SignatureArt, type SignatureSource } from '../../shared/contracts';
import { allow, allowTarget, describeFiles, isAllowed, isTargetAllowed } from './access';
import { EngineError } from './engine-error';
import { EngineHost } from './engine-host';
import { JobQueue } from './jobs';
import { log } from './logger';
import { cancelModel, downloadModel, initModel, modelInfo, removeModel } from './model';
import { initPaths, paths } from './paths';
import { handleProtocol, registerScheme } from './protocol';
import { addRecent, clearRecents, getQrCodes, getRecents, getSettings, getSignatures, keepsSignatures, setQrCodes, setSettings, setSignatures } from './store';
import { createWindow } from './window';

initPaths();
registerScheme();
app.setAppUserModelId('com.docly.app');
process.on('uncaughtException', (e) => log('error', 'uncaught', e));
process.on('unhandledRejection', (e) => log('error', 'unhandled rejection', e));

let win: BrowserWindow | undefined;
/** Name of the document with unsaved changes, if any. */
let unsaved = '';
const worker = new EngineHost('worker');
const viewer = new EngineHost('preview');
/** Photos have a process of their own: the AI model needs a lot of memory, and running out of it must not disturb other work. */
const photos = new EngineHost('photos');
const queue = new JobQueue({
  run: (id, request, onProgress) => (request.operation === 'remove-background' ? photos : worker).run(id, request, onProgress),
  cancel: (id) => { worker.cancel(id); photos.cancel(id); },
}, {
  changed: (job) => {
    win?.webContents.send('job', job);
    win?.setProgressBar(job.status === 'running' ? Math.max(0.02, job.progress) : queue.busy ? 0.02 : -1);
  },
  finished: (job) => {
    log('info', `${job.operation} ${job.status}`, job.error?.code);
    for (const o of job.result?.outputs ?? []) allow(o.path);
    const first = job.result?.outputs[0];
    if (first) addRecent({ id: job.id, operation: job.operation, title: job.result!.outputs.length > 1 ? path.basename(job.result!.folder) : path.basename(first.path), path: job.result!.outputs.length > 1 ? job.result!.folder : first.path, size: job.result!.outputSize, at: Date.now() });
  },
  idle: (batch) => {
    if (win && !win.isFocused()) win.flashFrame(true);
    const done = batch.find((j) => j.result?.outputs.length);
    if (done && getSettings().openFolderWhenDone) void shell.openPath(done.result!.folder);
  },
});

const filesFrom = (argv: string[]) => argv.slice(1).filter((a) => !a.startsWith('-') && path.isAbsolute(a) && /\.[^.\\/]+$/.test(a) && !a.toLowerCase().endsWith('.exe') && path.resolve(a) !== path.resolve(app.getAppPath()));

if (!app.requestSingleInstanceLock()) app.quit();
else {
  app.on('second-instance', async (_e, argv) => {
    if (!win) return;
    if (win.isMinimized()) win.restore();
    win.focus();
    const files = filesFrom(argv);
    if (files.length) win.webContents.send('open-files', await describeFiles(files));
  });
  void app.whenReady().then(start);
  app.on('window-all-closed', () => app.quit());
  app.on('will-quit', () => { cancelModel(); worker.dispose(); viewer.dispose(); photos.dispose(); });
}

async function start(): Promise<void> {
  mkdirSync(paths.temp(), { recursive: true });
  await clearTemp(); // Leftovers from a crash or power loss.
  await initModel((info) => win?.webContents.send('model', info));
  // Docly is offline by design: anything that is not its own protocol is refused. Only the AI model is fetched, when asked, through a connection of its own.
  session.defaultSession.webRequest.onBeforeRequest((d, done) => done({ cancel: !/^(docly|devtools|data|blob):/.test(d.url) }));
  nativeTheme.themeSource = getSettings().theme;
  handleProtocol(viewer);
  registerIpc();
  win = createWindow();
  win.on('focus', () => win?.flashFrame(false));
  win.on('close', (e) => {
    const ask = (message: string, detail: string, stay: string, leave: string) => dialog.showMessageBoxSync(win!, { type: 'question', title: 'Docly', message, detail, buttons: [stay, leave], defaultId: 0, cancelId: 0, noLink: true }) === 1;
    if (queue.busy && !ask('Docly is still working', 'If you close it now, unfinished files are discarded. Your originals are not affected.', 'Keep working', 'Close anyway')) return e.preventDefault();
    if (unsaved && !ask(`“${unsaved}” has unsaved changes`, 'If you close Docly now, your changes are lost. The original file stays as it is.', 'Keep editing', 'Discard and close')) e.preventDefault();
  });
  win.webContents.on('render-process-gone', (_e, d) => {
    log('error', 'interface stopped', d);
    unsaved = '';
    if (d.reason !== 'clean-exit') win?.webContents.reload();
  });
  win.once('show', () => { void viewer.warm(); void worker.warm(); });
  win.on('closed', () => (win = undefined));
  const initial = filesFrom(process.argv);
  if (initial.length) win.webContents.once('did-finish-load', async () => { const files = await describeFiles(initial); setTimeout(() => win?.webContents.send('open-files', files), 400); });
}

async function clearTemp(): Promise<number> {
  if (queue.busy) return 0;
  const before = await folderSize(paths.temp());
  for (const f of readdirSync(paths.temp())) await rm(path.join(paths.temp(), f), { recursive: true, force: true, maxRetries: 3, retryDelay: 100 }).catch((e) => log('warn', 'temp cleanup', e));
  return before;
}
async function folderSize(dir: string): Promise<number> {
  let total = 0;
  for (const e of await readdir(dir, { recursive: true, withFileTypes: true }).catch(() => [])) if (e.isFile()) total += (await stat(path.join(e.parentPath, e.name)).catch(() => ({ size: 0 }))).size;
  return total;
}

const FILTERS: Record<Exclude<FileKind, 'unsupported'>, { name: string; extensions: string[] }> = {
  pdf: { name: 'PDF documents', extensions: ['pdf'] }, image: { name: 'Images', extensions: IMAGE_EXTENSIONS }, drawing: { name: 'SVG drawings', extensions: DRAWING_EXTENSIONS }, office: { name: 'Documents', extensions: OFFICE_EXTENSIONS },
};

function registerIpc(): void {
  const handle = <A extends unknown[], R>(channel: string, fn: (...args: A) => R | Promise<R>) =>
    ipcMain.handle(channel, (event: IpcMainInvokeEvent, ...args) => {
      if (event.senderFrame?.url.startsWith('docly://app/') !== true) throw new Error('Blocked');
      return fn(...(args as A));
    });

  handle('pick-files', async (kinds: FileKind[], multiple: boolean): Promise<FileInfo[]> => {
    const valid = kinds.filter((k): k is keyof typeof FILTERS => k in FILTERS);
    const filters = valid.map((k) => FILTERS[k]);
    if (filters.length > 1) filters.unshift({ name: 'Supported files', extensions: filters.flatMap((f) => f.extensions) });
    const options: OpenDialogOptions = { title: 'Docly', filters, properties: multiple ? ['openFile', 'multiSelections'] : ['openFile'] };
    const r = await dialog.showOpenDialog(win!, options);
    return r.canceled ? [] : describeFiles(r.filePaths);
  });
  handle('pick-folder', async () => {
    const r = await dialog.showOpenDialog(win!, { title: 'Choose the output folder', properties: ['openDirectory', 'createDirectory'] });
    if (r.canceled) return null;
    allowTarget(r.filePaths[0]);
    return r.filePaths[0];
  });
  const KINDS: Record<string, string> = { pdf: 'PDF document', png: 'PNG picture', jpg: 'JPG picture', webp: 'WebP picture', svg: 'SVG drawing' };
  handle('pick-save', async (name: string, source?: string) => {
    const s = getSettings();
    const dir = s.outputMode === 'folder' && s.outputFolder ? s.outputFolder : source && isAllowed(source) ? path.dirname(source) : app.getPath('documents');
    const ending = extensionOf(name), extension = ending in KINDS ? ending : 'pdf';
    const r = await dialog.showSaveDialog(win!, { title: 'Save', defaultPath: path.join(dir, name), filters: [{ name: KINDS[extension], extensions: [extension] }], properties: ['showOverwriteConfirmation'] });
    if (r.canceled || !r.filePath) return null;
    allowTarget(r.filePath);
    return r.filePath;
  });
  handle('register-dropped', (files: string[]) => describeFiles(files.filter((f) => typeof f === 'string' && f)));
  const reply = async <T>(work: Promise<T>): Promise<Reply<T>> => {
    try { return { ok: true, value: await work }; } catch (e) {
      return { ok: false, error: e instanceof EngineError ? e.error : { code: 'internal', message: 'This file could not be opened.' } };
    }
  };
  const refused = { ok: false as const, error: { code: 'permission' as const, message: 'This file was not selected in Docly.' } };
  handle('open-pdf', (file: string, password?: string): Promise<Reply<PdfInfo>> | Reply<PdfInfo> => (isAllowed(file) ? reply(viewer.open(file, password)) : refused));
  handle('make-signature', (source: SignatureSource): Promise<Reply<SignatureArt>> | Reply<SignatureArt> => ('path' in source && !isAllowed(source.path) ? refused : reply(viewer.signature(source))));
  handle('get-signatures', () => getSignatures());
  handle('keeps-signatures', () => keepsSignatures());
  handle('set-signatures', (list: Signature[]) => setSignatures(list));
  handle('get-qr-codes', () => getQrCodes());
  handle('set-qr-codes', (list: QrCode[]) => setQrCodes(list));
  handle('make-logo', (file: string): Promise<Reply<string>> | Reply<string> => (isAllowed(file) ? reply(viewer.logo(file)) : refused));
  handle('cut-out', (file: string): Promise<Reply<Uint8Array>> | Reply<Uint8Array> => (isAllowed(file) ? reply(photos.cutOut(file)) : refused));
  handle('split-logo', (file: string, detail: LogoDetail): Promise<Reply<Logo>> | Reply<Logo> => (!isAllowed(file) ? refused : reply(photos.split(file, [1, 2, 3, 4, 5].includes(detail) ? detail : 3))));
  handle('model-info', () => modelInfo());
  handle('download-model', () => downloadModel());
  handle('cancel-model', () => cancelModel());
  handle('remove-model', async () => { photos.dispose(); return removeModel(); });
  handle('page-text', (docId: string, index: number): Promise<PageText> => viewer.text(docId, index).catch(() => ({ allowed: true, lines: [] })));
  handle('submit', (requests: JobRequest[]) => {
    const s = getSettings();
    return queue.submit(requests.map((r) => {
      const { imagePath, items = [] } = r.options as { imagePath?: string; items?: Annotation[] };
      const images = [...(imagePath ? [imagePath] : []), ...items.flatMap((a) => (a.kind === 'image' && !isPngData(a.path) ? [a.path] : []))];
      if (![...r.inputs.map((i) => i.path), ...images].every(isAllowed)) throw new Error('File was not selected by the user');
      if (r.outputFile && !isTargetAllowed(r.outputFile)) throw new Error('Output was not selected by the user');
      const chosen = r.outputDir && (isTargetAllowed(r.outputDir) || r.outputDir === s.outputFolder) ? r.outputDir : undefined;
      return { ...r, outputDir: chosen ?? (s.outputMode === 'folder' && s.outputFolder ? s.outputFolder : undefined) };
    }));
  });
  handle('cancel', (ids: string[]) => ids.forEach((id) => queue.cancel(id)));
  handle('retry', (id: string, password?: string) => queue.retry(id, password));
  handle('get-settings', () => getSettings());
  handle('set-settings', (patch: Partial<Settings>) => {
    const next = setSettings(patch);
    nativeTheme.themeSource = next.theme;
    return next;
  });
  handle('get-recents', () => getRecents());
  handle('clear-recents', () => clearRecents());
  const known = (p: string) => isAllowed(p) || getRecents().some((r) => r.path === p) || getRecents().some((r) => path.dirname(r.path) === p);
  handle('open-path', async (p: string) => (known(p) ? ((await shell.openPath(p)) ? 'This file no longer exists or cannot be opened.' : '') : 'This file is not available.'));
  handle('show-in-folder', (p: string) => { if (known(p)) shell.showItemInFolder(path.normalize(p)); });
  handle('app-info', async () => ({ version: app.getVersion(), electron: process.versions.electron, tempBytes: await folderSize(paths.temp()), logFile: paths.log() }));
  handle('clear-temp', () => clearTemp());
  handle('open-logs', () => shell.showItemInFolder(paths.log()));
  handle('open-licenses', async () => { await shell.openPath(paths.licenses()); });
  handle('set-unsaved', (name: string) => { unsaved = String(name).slice(0, 200); });
  handle('is-dark', () => nativeTheme.shouldUseDarkColors);
}
