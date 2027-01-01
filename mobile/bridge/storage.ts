import { EngineError } from '../../electron/main/engine-error';
import type { JobResult } from '../../shared/contracts';
import { OUTPUT, type Files } from '../protocol';

const CHUNK = 768 * 1024; // A multiple of 3, so that the base64 parts can be joined.
const native = () => window.DoclyNative;
const problem = (text: string) => new EngineError(/space|ENOSPC/i.test(text)
  ? { code: 'disk-full', message: 'There is not enough free space on this device.', hint: 'Free up some space and try again.' }
  : { code: 'permission', message: 'The file could not be saved on this device.', hint: 'Details are in the system log.' });
const ok = (answer: string): string => { if (answer.startsWith('!')) { native().log(`saving: ${answer}`); throw problem(answer); } return answer; };

const base64 = (blob: Blob) => new Promise<string>((resolve, reject) => {
  const reader = new FileReader();
  reader.onload = () => resolve((reader.result as string).slice((reader.result as string).indexOf(',') + 1));
  reader.onerror = () => reject(reader.error);
  reader.readAsDataURL(blob);
});

/** Where the system keeps the files that Docly made. Remembered, because recent files outlive the page. */
const KEY = 'docly.saved';
const addresses = new Map<string, string>(((): [string, string][] => { try { return JSON.parse(localStorage.getItem(KEY) ?? '[]'); } catch { return []; } })());
export const addressOf = (path: string): string | undefined => addresses.get(path);
function remember(path: string, address: string): void {
  addresses.delete(path); addresses.set(path, address);
  while (addresses.size > 400) addresses.delete(addresses.keys().next().value!);
  localStorage.setItem(KEY, JSON.stringify([...addresses]));
}

/** Copies the results of a job to Download/Docly. When one fails, none is left behind. */
export async function save({ result, files }: { result: JobResult; files: Files }): Promise<JobResult> {
  if (!files.length) return result;
  const inner = result.folder.slice(OUTPUT.length + 1), folder = inner && native().freeName('', inner, true);
  const done: string[] = [];
  let writing = '';
  try {
    const outputs: JobResult['outputs'] = [];
    for (const [path, blob] of files) {
      const name = native().freeName(folder, path.slice(path.lastIndexOf('/') + 1), false);
      writing = ok(native().begin(folder, name));
      for (let at = 0; at < blob.size; at += CHUNK) ok(native().write(writing, await base64(blob.slice(at, at + CHUNK))));
      const address = ok(native().finish(writing));
      writing = ''; done.push(address);
      const final = [OUTPUT, folder, name].filter(Boolean).join('/');
      remember(final, address);
      outputs.push({ path: final, size: blob.size });
    }
    return { ...result, outputs, folder: [OUTPUT, folder].filter(Boolean).join('/') };
  } catch (e) {
    for (const x of [writing, ...done]) if (x) native().discard(x);
    throw e;
  }
}
