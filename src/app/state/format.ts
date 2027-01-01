export function bytes(n: number): string {
  if (n < 1024) return `${n} B`;
  const units = ['KB', 'MB', 'GB'];
  let v = n / 1024, i = 0;
  while (v >= 1000 && i < units.length - 1) { v /= 1024; i++; }
  return `${v < 10 ? v.toFixed(1) : Math.round(v)} ${units[i]}`;
}
export function ago(at: number): string {
  const s = Math.max(0, (Date.now() - at) / 1000);
  if (s < 60) return 'Just now';
  if (s < 3600) return `${Math.floor(s / 60)} min ago`;
  if (s < 86400) return `${Math.floor(s / 3600)} h ago`;
  return new Date(at).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' });
}
export const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
export const folderOf = (p: string) => p.replace(/[\\/][^\\/]*$/, '');
/** Same file? Windows ignores case in paths; Linux does not. */
export const pathKey = (p: string) => (window.docly.platform === 'win32' ? p.toLowerCase() : p);
export const nameOf = (p: string) => p.replace(/^.*[\\/]/, '');
export const stem = (p: string) => nameOf(p).replace(/\.[^.]+$/, '');
/** Pictures come from the app itself, never from a network. */
const source = window.docly.platform === 'android' ? '/' : 'docly://';
export const pageUrl = (docId: string, index: number, w: number) => `${source}page/${docId}/${index}?w=${Math.round(w * Math.min(2, window.devicePixelRatio || 1))}`;
export const imageUrl = (path: string, w: number) => `${source}image/?w=${Math.round(w * Math.min(2, window.devicePixelRatio || 1))}&path=${encodeURIComponent(path)}`;
