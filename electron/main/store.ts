import { readFileSync, renameSync, writeFileSync, mkdirSync } from 'node:fs';
import path from 'node:path';
import { DEFAULT_SETTINGS, type RecentItem, type Settings } from '../../shared/contracts';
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

const oneOf = <T>(v: unknown, allowed: readonly T[], fallback: T): T => (allowed.includes(v as T) ? (v as T) : fallback);
const within = (v: unknown, min: number, max: number, fallback: number) => (typeof v === 'number' && v >= min && v <= max ? Math.round(v) : fallback);

/** A hand-edited or outdated settings file must never break the app: each value is checked on its own. */
export function sanitizeSettings(input: unknown): Settings {
  const s = (typeof input === 'object' && input ? input : {}) as Record<string, unknown>;
  const d = DEFAULT_SETTINGS;
  return {
    theme: oneOf(s['theme'], ['system', 'light', 'dark'] as const, d.theme),
    outputMode: oneOf(s['outputMode'], ['source', 'folder'] as const, d.outputMode),
    outputFolder: typeof s['outputFolder'] === 'string' ? s['outputFolder'] : d.outputFolder,
    pageSize: oneOf(s['pageSize'], ['a3', 'a4', 'a5', 'letter', 'legal', 'fit'] as const, d.pageSize),
    imageQuality: within(s['imageQuality'], 10, 100, d.imageQuality),
    dpi: within(s['dpi'], 72, 600, d.dpi),
    compression: oneOf(s['compression'], ['light', 'balanced', 'strong'] as const, d.compression),
    showRecents: typeof s['showRecents'] === 'boolean' ? s['showRecents'] : d.showRecents,
    openFolderWhenDone: typeof s['openFolderWhenDone'] === 'boolean' ? s['openFolderWhenDone'] : d.openFolderWhenDone,
  };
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
