import { randomBytes } from 'node:crypto';
import { constants } from 'node:fs';
import { access, copyFile, mkdir, open, rename, rm, rmdir, stat } from 'node:fs/promises';
import path from 'node:path';
import type { OutputFile } from '../../../shared/contracts';
import { DoclyError, cancelled } from './errors';

const RESERVED = /^(con|prn|aux|nul|com\d|lpt\d)$/i;

/** Makes a Windows-safe file name while keeping accents, spaces and non-Latin text. */
export function safeName(name: string): string {
  let out = name.replace(/[<>:"/\\|?*\u0000-\u001f]/g, '_').replace(/[. ]+$/, '').trim();
  if (out.length > 180) out = out.slice(0, 180).trimEnd();
  if (!out || RESERVED.test(out)) out = `_${out}`;
  return out;
}

export function baseName(file: string): string {
  const { name, base } = path.parse(file);
  return name || base;
}

const numbered = (target: string, n: number) => {
  if (n === 0) return target;
  const { dir, name, ext } = path.parse(target);
  return path.join(dir, `${name} (${n})${ext}`);
};

/** Creates an empty placeholder so nothing else can take the name meanwhile. Never touches existing files. */
async function reserveFile(target: string): Promise<string> {
  for (let n = 0; n < 10_000; n++) {
    const candidate = numbered(target, n);
    try {
      await (await open(candidate, 'wx')).close();
      return candidate;
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== 'EEXIST') throw e;
    }
  }
  throw new DoclyError('permission', 'Too many files share this name.', 'Choose another output folder.');
}
async function reserveDir(target: string): Promise<string> {
  for (let n = 0; n < 10_000; n++) {
    const candidate = n === 0 ? target : `${target} (${n})`;
    try {
      await mkdir(candidate);
      return candidate;
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== 'EEXIST') throw e;
    }
  }
  throw new DoclyError('permission', 'Too many folders share this name.', 'Choose another output folder.');
}

/** Antivirus and indexing often hold a brand-new file for a moment, and Windows then refuses to rename it. */
async function renameWithRetry(from: string, to: string): Promise<void> {
  for (let attempt = 0; ; attempt++) {
    try { return await rename(from, to); } catch (e) {
      const code = (e as NodeJS.ErrnoException).code ?? '';
      if (attempt >= 9 || !['EPERM', 'EACCES', 'EBUSY'].includes(code)) throw e;
      await new Promise((r) => setTimeout(r, 30 * (attempt + 1)));
    }
  }
}

export interface Staged { file: string; name: string }
export interface PublishTarget { dir: string; subfolder?: string; exactFile?: string }

/**
 * Moves finished, validated files to their destination. Each file is copied next to its target
 * and renamed into place, so a crash can't leave a half-written document. If anything fails or
 * the job is cancelled, every file already published by this call is removed again.
 */
export async function publish(staged: Staged[], target: PublishTarget, signal?: AbortSignal): Promise<OutputFile[]> {
  const created: string[] = [];
  let createdDir: string | undefined;
  let part: string | undefined;
  try {
    let dir = target.exactFile ? path.dirname(target.exactFile) : target.dir;
    try {
      await access(dir, constants.W_OK);
      if (!(await stat(dir)).isDirectory()) throw new Error('not a folder');
    } catch (cause) {
      throw new DoclyError('permission', 'The output folder is not available.', 'Check that it exists and that you can save files there.', { cause });
    }
    if (target.subfolder && !target.exactFile) {
      dir = createdDir = await reserveDir(path.join(dir, safeName(target.subfolder)));
    }
    const outputs: OutputFile[] = [];
    for (const item of staged) {
      if (signal?.aborted) throw cancelled();
      part = path.join(dir, `.docly-${randomBytes(6).toString('hex')}.part`);
      await copyFile(item.file, part, constants.COPYFILE_EXCL);
      const { size } = await stat(part);
      let final: string;
      if (target.exactFile) {
        final = target.exactFile;
      } else {
        const { name, ext } = path.parse(item.name);
        final = await reserveFile(path.join(dir, safeName(name) + ext));
        created.push(final);
      }
      await renameWithRetry(part, final);
      part = undefined;
      outputs.push({ path: final, size });
    }
    return outputs;
  } catch (e) {
    if (part) await rm(part, { force: true }).catch(() => {});
    for (const f of created) await rm(f, { force: true }).catch(() => {});
    if (createdDir) await rmdir(createdDir).catch(() => {});
    throw e;
  }
}
