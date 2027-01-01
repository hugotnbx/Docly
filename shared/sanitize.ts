/** Checks on what was saved earlier, for the desktop and the Android version. */
import { DEFAULT_SETTINGS, MAX_SIGNATURES, isPngData, type Settings, type Signature } from './contracts';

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

/** A damaged or edited file must not bring anything unexpected into the interface. */
export function sanitizeSignatures(input: unknown): Signature[] {
  const size = (n: unknown): n is number => typeof n === 'number' && n > 0 && n < 100_000;
  return (Array.isArray(input) ? input : []).filter((s): s is Signature => !!s && typeof s.id === 'string' && /^#[0-9a-f]{6}$/i.test(s.color) && size(s.width) && size(s.height)
    && (s.kind === 'ink' ? typeof s.path === 'string' && /^[MLQCZ\d .-]+$/.test(s.path) : s.kind === 'picture' && typeof s.image === 'string' && isPngData(s.image))).slice(0, MAX_SIGNATURES);
}
