import { stat } from 'node:fs/promises';
import path from 'node:path';
import { kindOf, type FileInfo } from '../../shared/contracts';

/**
 * Files the user picked, dropped or opened. The UI can only ask the engine to work on these,
 * so even a compromised page could not read arbitrary files.
 */
const allowed = new Set<string>();
const writable = new Set<string>();
// Windows ignores case in paths; Linux does not.
const key = (p: string) => (process.platform === 'win32' ? path.resolve(p).toLowerCase() : path.resolve(p));

export const allow = (p: string) => void allowed.add(key(p));
export const isAllowed = (p: string) => allowed.has(key(p));
export const allowTarget = (p: string) => void writable.add(key(p));
export const isTargetAllowed = (p: string) => writable.has(key(p));

export async function describeFiles(files: string[]): Promise<FileInfo[]> {
  return Promise.all(files.map(async (file): Promise<FileInfo> => {
    const base = { path: file, name: path.basename(file), size: 0, kind: kindOf(file) };
    try {
      const s = await stat(file);
      if (s.isDirectory()) return { ...base, kind: 'unsupported', error: { code: 'unsupported', message: 'Folders cannot be added. Add the files inside instead.' } };
      allow(file);
      if (s.size === 0) return { ...base, error: { code: 'empty', message: 'This file is empty.' } };
      if (base.kind === 'unsupported') return { ...base, size: s.size, error: { code: 'unsupported', message: 'Docly does not support this type of file.' } };
      return { ...base, size: s.size };
    } catch {
      return { ...base, error: { code: 'not-found', message: 'This file could not be opened.' } };
    }
  }));
}
