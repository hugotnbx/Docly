import { safeStorage } from 'electron';
import { readFileSync, renameSync, writeFileSync, mkdirSync } from 'node:fs';
import path from 'node:path';
import type { RecentItem, Settings, Signature } from '../../shared/contracts';
import { sanitizeSettings, sanitizeSignatures } from '../../shared/sanitize';
import { log } from './logger';
import { paths } from './paths';

function readJson(name: string): unknown {
  try { return JSON.parse(readFileSync(paths.data(name), 'utf8')); } catch (e) {
    if ((e as NodeJS.ErrnoException).code !== 'ENOENT') log('warn', `${name} is unreadable, using defaults`, e);
    return undefined;
  }
}
function writeJson(name: string, value: unknown): void {
  const file = paths.data(name);
  // Antivirus can hold the file for a moment. If it stays blocked, the value lives on in memory until the next write.
  for (let attempt = 1; ; attempt++) {
    try {
      mkdirSync(path.dirname(file), { recursive: true });
      writeFileSync(`${file}.tmp`, JSON.stringify(value, null, 2));
      return renameSync(`${file}.tmp`, file);
    } catch (e) {
      if (attempt === 5) return log('warn', `${name} could not be saved`, e);
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 20);
    }
  }
}

let settings: Settings | undefined;
export const getSettings = (): Settings => (settings ??= sanitizeSettings(readJson('settings.json')));
export function setSettings(patch: Partial<Settings>): Settings {
  settings = sanitizeSettings({ ...getSettings(), ...patch });
  writeJson('settings.json', settings);
  if (!settings.showRecents) clearRecents();
  return settings;
}

/** More than Home shows, so that the list stays full when an entry is replaced. */
const RECENTS = 10;
let recents: RecentItem[] | undefined;
export function getRecents(): RecentItem[] {
  if (!recents) {
    const raw = readJson('recents.json');
    recents = Array.isArray(raw) ? raw.filter((r) => r && typeof r.path === 'string' && typeof r.title === 'string').slice(0, RECENTS) : [];
  }
  return recents;
}
export function addRecent(item: RecentItem): void {
  if (!getSettings().showRecents) return;
  recents = [item, ...getRecents().filter((r) => r.path !== item.path)].slice(0, RECENTS);
  writeJson('recents.json', recents);
}
export function clearRecents(): void { recents = []; writeJson('recents.json', []); }

let signatures: Signature[] | undefined;
/** Signatures are encrypted with a key that the system keeps for this user account. */
export function getSignatures(): Signature[] {
  if (!signatures) {
    const raw = readJson('signatures.json') as { data?: unknown } | undefined;
    try { signatures = sanitizeSignatures(typeof raw?.data === 'string' ? JSON.parse(safeStorage.decryptString(Buffer.from(raw.data, 'base64'))) : []); }
    catch (e) { log('warn', 'saved signatures cannot be read', e); signatures = []; }
  }
  return signatures;
}
export const keepsSignatures = (): boolean => safeStorage.isEncryptionAvailable();
export function setSignatures(list: Signature[]): void {
  signatures = sanitizeSignatures(list);
  // Without a system key there is nothing safe to write: the signatures then last until Docly closes.
  if (!keepsSignatures()) return log('warn', 'no system key: signatures are not saved');
  writeJson('signatures.json', { data: safeStorage.encryptString(JSON.stringify(signatures)).toString('base64') });
}
