import { randomBytes } from 'node:crypto';
import { rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { config, qpdfPath } from '../core/config';
import { DoclyError } from '../core/errors';
import { runProcess, type RunResult } from './process';

/**
 * Runs qpdf. Arguments go through a temporary file: that keeps passwords out of the process
 * list and avoids the Windows command-line length limit on long page lists.
 */
async function raw(args: string[], signal?: AbortSignal): Promise<RunResult> {
  if (args.some((a) => /[\r\n]/.test(a))) throw new DoclyError('invalid-options', 'Passwords and names cannot contain line breaks.');
  const argFile = path.join(config().tempDir, `args-${randomBytes(8).toString('hex')}.txt`);
  await writeFile(argFile, args.join('\n'), { encoding: 'utf8', mode: 0o600 });
  try {
    return await runProcess(qpdfPath(), [`@${argFile}`], { signal });
  } finally {
    await rm(argFile, { force: true });
  }
}

const damaged = (cause?: string) =>
  new DoclyError('corrupted', 'This PDF is damaged and could not be read.', 'Try opening it in another app and saving a new copy.', { cause });

export async function qpdf(args: string[], signal?: AbortSignal): Promise<string> {
  const r = await raw(args, signal);
  // Exit code 3 means "succeeded with warnings", typical for slightly broken files qpdf repaired.
  if (r.code === 0 || r.code === 3) return r.stdout;
  if (/invalid password/i.test(r.stderr)) throw new DoclyError('password-wrong', 'The password is not correct.');
  if (/No space left/i.test(r.stderr)) throw new DoclyError('disk-full', 'There is not enough free disk space.');
  throw damaged(r.stderr);
}

export interface Encryption { encrypted: boolean; needsPassword: boolean; owner: boolean; canExtract: boolean; canModify: boolean }

export async function encryptionOf(file: string, password: string | undefined, signal?: AbortSignal): Promise<Encryption> {
  const r = await raw([...(password ? [`--password=${password}`] : []), '--show-encryption', file], signal);
  // For --show-encryption, qpdf reports a wrong password on stdout and still exits with 0.
  if (/invalid password/i.test(r.stderr) || /Incorrect password supplied/i.test(r.stdout)) return { encrypted: true, needsPassword: true, owner: false, canExtract: false, canModify: false };
  if (r.code !== 0 && r.code !== 3) throw damaged(r.stderr);
  if (/File is not encrypted/i.test(r.stdout)) return { encrypted: false, needsPassword: false, owner: true, canExtract: true, canModify: true };
  const allowed = (what: string) => new RegExp(`^${what}: allowed`, 'mi').test(r.stdout);
  const owner = /Supplied password is owner password/i.test(r.stdout);
  return {
    encrypted: true, needsPassword: false, owner,
    canExtract: owner || allowed('extract for any purpose'),
    canModify: owner || (allowed('modify anything') && allowed('modify document assembly')),
  };
}

/** Structural check of a finished file. */
export async function checkPdf(file: string, signal?: AbortSignal): Promise<void> {
  const r = await raw(['--check', file], signal);
  if (r.code !== 0 && r.code !== 3) throw new DoclyError('conversion', 'The result did not pass its integrity check, so it was not saved.', undefined, { cause: r.stderr });
}
