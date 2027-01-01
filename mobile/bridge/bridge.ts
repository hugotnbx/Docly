import { fromSvg } from '../../shared/logo';
import { EngineError } from '../../electron/main/engine-error';
import { JobQueue } from '../../electron/main/jobs';
import { IMAGE_EXTENSIONS, kindOf, type DoclyApi, type FileInfo, type FileKind, type Job, type ModelInfo, type RecentItem, type Reply } from '../../shared/contracts';
import { sanitizeQrCodes, sanitizeSettings, sanitizeSignatures } from '../../shared/sanitize';
import { OUTPUT } from '../protocol';
import { Engine } from './engine';
import './native';
import { addressOf, save } from './storage';

/*
 * The Android counterpart of the preload script and the main process: it gives the interface the same `window.docly`.
 * Everything runs in this page and its workers. The app has no permission to use the network.
 */
const native = window.DoclyNative;
const files = new Map<string, Blob>();
const viewer = new Engine('viewer', files), worker = new Engine('worker', files);

const read = (key: string): unknown => { try { return JSON.parse(localStorage.getItem(`docly.${key}`) ?? 'null'); } catch { return null; } };
const write = (key: string, value: unknown) => localStorage.setItem(`docly.${key}`, JSON.stringify(value));
function listeners<T>() {
  const all = new Set<(v: T) => void>();
  return { emit: (v: T) => all.forEach((f) => f(v)), on: (f: (v: T) => void) => { all.add(f); return () => void all.delete(f); } };
}
const jobs = listeners<Job>(), themes = listeners<boolean>(), opened = listeners<FileInfo[]>();

// Files
const paths = new Map<string, string>();
/** Makes a chosen file available to the engine. The same file always gets the same path. */
function add(file: File): FileInfo {
  const key = `${file.name}|${file.size}|${file.lastModified}`, path = paths.get(key) ?? `/files/${paths.size + 1}/${file.name.replaceAll('/', '_')}`;
  const info: FileInfo = { path, name: file.name, size: file.size, kind: kindOf(file.name) };
  // Photo pickers and other apps do not always give a name with an ending.
  if (info.kind === 'unsupported' && (file.type === 'application/pdf' || file.type.startsWith('image/'))) info.kind = file.type === 'application/pdf' ? 'pdf' : file.type.startsWith('image/svg') ? 'drawing' : 'image';
  if (!file.size) return { ...info, error: { code: 'empty', message: 'This file is empty.' } };
  if (info.kind === 'office') return { ...info, kind: 'unsupported', error: { code: 'unsupported', message: 'Word, Excel and PowerPoint files can only be converted in Docly for Windows and Linux.' } };
  if (info.kind === 'unsupported') return { ...info, error: { code: 'unsupported', message: 'Docly does not support this type of file.' } };
  if (!files.has(path)) { paths.set(key, path); files.set(path, file); for (const e of [viewer, worker]) e.mount([[path, file]]); }
  return info;
}
/** Results of earlier work are fetched from the device when they are opened again. */
async function ensure(path: string): Promise<void> {
  const address = files.has(path) ? undefined : addressOf(path);
  if (!address) return;
  const r = await fetch(`/saved/${encodeURIComponent(address)}`);
  if (!r.ok) throw new EngineError({ code: 'not-found', message: 'This file no longer exists.' });
  const blob = await r.blob();
  files.set(path, blob);
  for (const e of [viewer, worker]) e.mount([[path, blob]]);
}
function choose(kinds: FileKind[], multiple: boolean): Promise<FileInfo[]> {
  return new Promise((resolve) => {
    const accept = kinds.flatMap((k) => (k === 'pdf' ? ['application/pdf'] : k === 'image' ? ['image/*', ...IMAGE_EXTENSIONS.map((x) => `.${x}`)] : k === 'drawing' ? ['image/svg+xml', '.svg'] : []));
    const input = Object.assign(document.createElement('input'), { type: 'file', multiple, accept: accept.join(','), hidden: true });
    input.id = 'docly-files';
    document.getElementById(input.id)?.remove();
    const end = () => { resolve([...(input.files ?? [])].map(add)); input.remove(); };
    input.addEventListener('change', end); input.addEventListener('cancel', end);
    document.body.append(input);
    input.click();
  });
}
async function receive(): Promise<void> {
  const list = JSON.parse(native.received()) as { id: string; name: string }[];
  if (!list.length) return;
  const got = await Promise.all(list.map(async ({ id, name }): Promise<FileInfo> => {
    try {
      const answer = await fetch(`/received/${id}`);
      if (!answer.ok) throw new Error(name);
      const blob = await answer.blob();
      return add(new File([blob], name, { type: blob.type, lastModified: 0 }));
    } catch { return { path: name, name, size: 0, kind: kindOf(name), error: { code: 'not-found', message: 'This file could not be opened.' } }; }
  }));
  opened.emit(got);
}
window.doclyReceived = () => void receive();

// Work
let recents = ((read('recents') as RecentItem[] | null) ?? []).slice(0, 10);
const queue = new JobQueue({
  run: async (id, request, onProgress) => {
    const finished = await worker.run(id, request, onProgress);
    onProgress(0.99, 'Saving');
    return save(finished);
  },
  cancel: (id) => worker.cancel(id),
}, {
  changed: (job) => { jobs.emit(job); native.busy(queue.busy); },
  finished: (job) => {
    const r = job.result, first = r?.outputs[0];
    if (!first || !settings.showRecents) return;
    const path = r.outputs.length > 1 ? r.folder : first.path;
    recents = [{ id: job.id, operation: job.operation, title: path.slice(path.lastIndexOf('/') + 1), path, size: r.outputSize, at: Date.now() }, ...recents.filter((x) => x.path !== path)].slice(0, 10);
    write('recents', recents);
  },
  idle: () => native.busy(false),
}, 1); // One at a time: a phone has little memory to spare.

const reply = async <T>(work: () => Promise<T>): Promise<Reply<T>> => {
  try { return { ok: true, value: await work() }; } catch (e) {
    return { ok: false, error: e instanceof EngineError ? e.error : { code: 'internal', message: 'This file could not be opened.' } };
  }
};

// Settings
let settings = sanitizeSettings(read('settings'));
const systemDark = matchMedia('(prefers-color-scheme: dark)');
const isDark = () => (settings.theme === 'system' ? systemDark.matches : settings.theme === 'dark');
const applyTheme = () => { native.dark(isDark()); themes.emit(isDark()); };
systemDark.addEventListener('change', applyTheme);
native.dark(isDark());

// Page pictures: the interface asks for addresses like on the desktop, and a service worker passes the requests on to here.
const previews = (async () => {
  if (!('serviceWorker' in navigator)) return;
  navigator.serviceWorker.addEventListener('message', ({ data, ports: [port] }: MessageEvent<{ path: string }>) => {
    const url = new URL(data.path, location.origin), width = Number(url.searchParams.get('w')) || 200, [, kind, docId, index] = url.pathname.split('/');
    const picture = kind === 'page' ? viewer.page(docId, Number(index), width) : ensure(url.searchParams.get('path') ?? '').then(() => viewer.image(url.searchParams.get('path') ?? '', width));
    picture.then((bytes) => port.postMessage(bytes), () => port.postMessage(null));
  });
  navigator.serviceWorker.startMessages();
  await navigator.serviceWorker.register('/pictures.js');
  if (!navigator.serviceWorker.controller) await new Promise<void>((done) => navigator.serviceWorker.addEventListener('controllerchange', () => done(), { once: true }));
})().catch((e) => native.log(`previews: ${e}`));

/** The licences of everything in the app, on a page of their own. */
async function licenses(): Promise<void> {
  const text = await (await fetch('/THIRD_PARTY_NOTICES.txt')).text();
  const dialog = document.createElement('dialog'), bar = document.createElement('div'), title = document.createElement('b'), close = document.createElement('button'), pre = document.createElement('pre');
  dialog.className = 'licenses'; bar.className = 'toolbar'; close.className = 'btn'; title.textContent = 'Licences'; close.textContent = 'Close'; pre.textContent = text;
  close.onclick = () => dialog.close(); dialog.onclose = () => dialog.remove();
  bar.append(title, close); dialog.append(bar, pre); document.body.append(dialog); dialog.showModal();
}

/** The back button: closes what is open on top, then goes back. False means that Docly itself should close. */
window.doclyBack = () => {
  const dialog = [...document.querySelectorAll('dialog')].filter((d) => d.open).at(-1);
  if (dialog) { dialog.close(); return true; }
  if (document.querySelector('.menu')) { document.dispatchEvent(new MouseEvent('click', { bubbles: true })); return true; }
  if (/^#?\/?$/.test(location.hash)) return false;
  history.back();
  return true;
};

/** An SVG that Docly did not make, drawn as a picture. Only a page can do that, and a picture can neither run scripts nor load anything. */
async function drawn(path: string): Promise<string> {
  const text = await files.get(path)!.text(), to = `${path}.png`, image = new Image();
  if (fromSvg(text) || files.has(to)) return fromSvg(text) ? path : to;
  const bytes = new TextEncoder().encode(text); let data = '';
  for (let i = 0; i < bytes.length; i += 0x8000) data += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  image.src = `data:image/svg+xml;base64,${btoa(data)}`;
  await image.decode().catch(() => { throw new EngineError({ code: 'corrupted', message: 'This drawing is damaged and could not be read.' }); });
  const k = 1600 / Math.max(image.naturalWidth, image.naturalHeight, 1), canvas = Object.assign(document.createElement('canvas'), { width: Math.max(1, Math.round(image.naturalWidth * k)), height: Math.max(1, Math.round(image.naturalHeight * k)) });
  canvas.getContext('2d')!.drawImage(image, 0, 0, canvas.width, canvas.height);
  const blob = await new Promise<Blob | null>((done) => canvas.toBlob(done));
  if (!blob) throw new EngineError({ code: 'too-large', message: 'This drawing is too large for this device.' });
  files.set(to, blob);
  for (const e of [viewer, worker]) e.mount([[to, blob]]);
  return to;
}
const free = (name: string) => `${OUTPUT}/${native.freeName('', name, false)}`;
const noModel: ModelInfo = { status: 'missing', size: 0, received: 0 };
const api: DoclyApi = {
  platform: 'android',
  pickFiles: async (kinds, multiple) => { const list = await choose(kinds, multiple); await previews; return list; },
  pickFolder: async () => null,
  pickSavePath: async (name) => free(name),
  registerDropped: async (list) => { await previews; return list.map(add); },
  openPdf: (path, password) => reply(async () => { await Promise.all([ensure(path), previews]); return viewer.open(path, password); }),
  pageText: (docId, index) => viewer.text(docId, index).catch(() => ({ allowed: true, lines: [] })),
  makeSignature: (source) => reply(() => viewer.signature(source)),
  getSignatures: async () => sanitizeSignatures(read('signatures')),
  keepsSignatures: async () => true,
  setSignatures: async (list) => write('signatures', sanitizeSignatures(list)),
  getQrCodes: async () => sanitizeQrCodes(read('qr-codes')),
  setQrCodes: async (list) => { try { write('qr-codes', sanitizeQrCodes(list)); return true; } catch (e) { native.log(`qr codes: ${e}`); return false; } },
  makeLogo: (path) => reply(() => viewer.logo(path)),
  // Removing backgrounds needs more memory and speed than a phone has. The interface does not offer it here.
  cutOut: async () => ({ ok: false, error: { code: 'unsupported', message: 'This is only available in Docly for Windows and Linux.' } }),
  splitLogo: (path, detail) => reply(async () => { await ensure(path); return viewer.split(/\.svg$/i.test(path) || files.get(path)?.type === 'image/svg+xml' ? await drawn(path) : path, detail); }),
  modelInfo: async () => noModel, downloadModel: async () => noModel, removeModel: async () => noModel, cancelModel: async () => {}, onModel: () => () => {},
  submit: async (requests) => {
    for (const r of requests) for (const i of r.inputs) await ensure(i.path).catch(() => {});
    return queue.submit(requests.map((r) => ({ ...r, outputDir: OUTPUT })));
  },
  cancel: async (ids) => ids.forEach((id) => queue.cancel(id)),
  retry: async (id, password) => queue.retry(id, password),
  onJob: jobs.on,
  onOpenFiles: (listener) => { const off = opened.on(listener); void receive(); return off; },
  getSettings: async () => settings,
  setSettings: async (patch) => {
    settings = sanitizeSettings({ ...settings, ...patch });
    write('settings', settings);
    if (!settings.showRecents) { recents = []; write('recents', recents); }
    applyTheme();
    return settings;
  },
  onTheme: themes.on,
  isDark: async () => isDark(),
  setUnsaved: async () => {}, // Going back or to another app keeps the document open.
  getRecents: async () => recents,
  clearRecents: async () => { recents = []; write('recents', recents); },
  openPath: async (path) => {
    const address = addressOf(path);
    if (!address) return path.startsWith(OUTPUT) && native.openFolder(path.slice(OUTPUT.length + 1)) ? '' : `Your files are in ${path.slice(1)}.`;
    if (!native.exists(address)) return 'This file no longer exists.';
    return native.open(address) ? '' : 'There is no app on this device that opens this type of file.';
  },
  showInFolder: async (path) => { const address = addressOf(path); if (address && native.exists(address)) native.share(JSON.stringify([address])); },
  appInfo: async () => ({ version: native.version(), electron: '', tempBytes: 0, logFile: '' }),
  clearTemp: async () => 0,
  openLogs: async () => {},
  openLicenses: licenses,
};
window.docly = api;
document.documentElement.dataset['platform'] = 'android';
addEventListener('load', () => setTimeout(() => void viewer.warm(), 300));
