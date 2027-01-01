import { app, session, type Session } from 'electron';
import { createHash } from 'node:crypto';
import { createWriteStream } from 'node:fs';
import { mkdir, readdir, rename, rm, stat } from 'node:fs/promises';
import path from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import type { JobError, ModelInfo } from '../../shared/contracts';
import { log } from './logger';
import { paths } from './paths';

/*
 * The AI model that removes backgrounds: ISNet (Apache-2.0, https://github.com/xuebinqin/DIS), as published by the rembg project.
 * This download is the only time that Docly uses the internet. It starts when the user presses the button, and sends nothing but the request for this file.
 */
interface Source { url: string; size: number; sha256: string }
const ISNET: Source = { url: 'https://github.com/danielgatis/rembg/releases/download/v0.0.0/isnet-general-use.onnx', size: 178_648_008, sha256: '60920e99c45464f2ba57bee2ad08c919a52bbf852739e96947fbb4358c0d964a' };
/** Tests use a small model from this computer. An installed copy only ever accepts the real one. */
const source: Source = !app.isPackaged && process.env['DOCLY_MODEL'] ? (JSON.parse(process.env['DOCLY_MODEL']) as Source) : ISNET;

let info: ModelInfo = { status: 'missing', size: source.size, received: 0 };
let work: Promise<ModelInfo> | undefined;
let stop: AbortController | undefined;
let notify: (info: ModelInfo) => void = () => {};
const set = (next: Partial<ModelInfo>): ModelInfo => { info = { ...info, error: undefined, ...next }; notify(info); return info; };

/** Looks for the model when Docly starts, and clears away a download that was cut short. */
export async function initModel(changed: (info: ModelInfo) => void): Promise<void> {
  notify = changed;
  for (const f of await readdir(path.dirname(paths.model())).catch(() => [])) if (f.endsWith('.part')) await rm(path.join(path.dirname(paths.model()), f), { force: true }).catch(() => {});
  const found = await stat(paths.model()).catch(() => undefined);
  // The content was checked when it was downloaded.
  if (found?.size === source.size) set({ status: 'ready', received: source.size });
}
export const modelInfo = (): ModelInfo => info;
export const cancelModel = (): void => stop?.abort();
/** Starting twice follows the same download. */
export const downloadModel = (): Promise<ModelInfo> => (info.status === 'ready' ? Promise.resolve(info) : (work ??= download().finally(() => (work = undefined))));
export async function removeModel(): Promise<ModelInfo> {
  if (info.status !== 'ready') return info;
  await rm(paths.model(), { force: true, maxRetries: 5, retryDelay: 200 });
  return set({ status: 'missing', received: 0 });
}

/** A connection of its own, without cookies or cache, that reaches GitHub and nothing else. The rest of Docly stays offline. */
function network(): Session {
  const s = session.fromPartition('model-download'), own = new URL(source.url);
  s.setUserAgent('Docly');
  s.webRequest.onBeforeRequest((d, done) => {
    const u = new URL(d.url), github = u.protocol === 'https:' && (u.hostname === 'github.com' || u.hostname.endsWith('.githubusercontent.com'));
    done({ cancel: !(github || u.origin === own.origin) });
  });
  return s;
}

async function download(): Promise<ModelInfo> {
  const file = paths.model(), part = `${file}.part`, { signal } = (stop = new AbortController());
  set({ status: 'downloading', received: 0 });
  // A connection that has gone quiet would otherwise keep the user waiting for ever.
  let quiet: NodeJS.Timeout | undefined;
  const silence = new AbortController(), alive = () => { clearTimeout(quiet); quiet = setTimeout(() => silence.abort(), 60_000); };
  try {
    await mkdir(path.dirname(file), { recursive: true });
    alive();
    const answer = await network().fetch(source.url, { signal: AbortSignal.any([signal, silence.signal]), credentials: 'omit', cache: 'no-store' });
    if (!answer.ok || !answer.body) throw new Error(`the server answered ${answer.status}`);
    const hash = createHash('sha256');
    let received = 0, shown = Date.now();
    await pipeline(Readable.fromWeb(answer.body as never), async function* (chunks: AsyncIterable<Buffer>) {
      for await (const chunk of chunks) {
        alive();
        hash.update(chunk);
        received += chunk.length;
        if (received > source.size) throw new Error('the file is longer than expected');
        if (Date.now() - shown > 150) { shown = Date.now(); set({ received }); }
        yield chunk;
      }
    }, createWriteStream(part), { signal: AbortSignal.any([signal, silence.signal]) });
    if (received !== source.size || hash.digest('hex') !== source.sha256) throw Object.assign(new Error(`the file is not the expected one (${received} bytes)`), { code: 'CHANGED' });
    await rename(part, file);
    log('info', 'AI model downloaded');
    return set({ status: 'ready', received });
  } catch (e) {
    await rm(part, { force: true, maxRetries: 5, retryDelay: 200 }).catch(() => {});
    if (signal.aborted) return set({ status: 'missing', received: 0 });
    log('warn', 'the AI model could not be downloaded', e);
    return set({ status: 'missing', received: 0, error: reason(e) });
  } finally { clearTimeout(quiet); }
}
function reason(e: unknown): JobError {
  const code = (e as NodeJS.ErrnoException).code;
  if (code === 'ENOSPC') return { code: 'disk-full', message: 'There is not enough free disk space for the AI model.', hint: 'Free up some space and try again.' };
  if (code === 'EACCES' || code === 'EPERM' || code === 'EROFS') return { code: 'permission', message: 'The AI model could not be saved on this computer.', hint: 'Try again. If it keeps failing, a security program may be blocking it.' };
  if (code === 'CHANGED') return { code: 'corrupted', message: 'The downloaded file is not the expected one, so it was not kept.', hint: 'Try again later, or from another network.' };
  return { code: 'internal', message: 'The AI model could not be downloaded.', hint: 'Check your internet connection and try again.' };
}
