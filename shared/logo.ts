/** A logo or drawing as separate elements: their geometry, and their SVG file. Used by the interface and by the engine. */
import { isPngData, type Logo, type LogoFill, type LogoItem, type Matrix, type Point } from './contracts';
import { isColor } from './qr';

export const UNMOVED: Matrix = [1, 0, 0, 1, 0, 0];
export const MAX_ITEMS = 2000;
export interface Box { x: number; y: number; width: number; height: number }

/** First `b`, then `a`. */
export const times = (a: Matrix, b: Matrix): Matrix => [
  a[0] * b[0] + a[2] * b[1], a[1] * b[0] + a[3] * b[1], a[0] * b[2] + a[2] * b[3], a[1] * b[2] + a[3] * b[3], a[0] * b[4] + a[2] * b[5] + a[4], a[1] * b[4] + a[3] * b[5] + a[5]];
export const place = (m: Matrix, [x, y]: Point): Point => [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]];
export function inverse(m: Matrix): Matrix {
  const k = m[0] * m[3] - m[1] * m[2] || 1e-9;
  return [m[3] / k, -m[1] / k, -m[2] / k, m[0] / k, (m[2] * m[5] - m[3] * m[4]) / k, (m[1] * m[4] - m[0] * m[5]) / k];
}
export const shift = (x: number, y: number): Matrix => [1, 0, 0, 1, x, y];
export const scaled = (k: number, [x, y]: Point): Matrix => [k, 0, 0, k, x - k * x, y - k * y];
export function turned(angle: number, [x, y]: Point): Matrix { const c = Math.cos(angle), s = Math.sin(angle); return [c, s, -s, c, x - c * x + s * y, y - s * x - c * y]; }

// Paths are written with M, L, C and Z only, in absolute positions.
export type Step = { c: 'M' | 'L' | 'C' | 'Z'; p: Point[] };
export function steps(d: string): Step[] {
  return [...d.matchAll(/([MLCZ])([^MLCZ]*)/g)].map(([, c, rest]) => { const n = (rest.match(/-?[\d.]+/g) ?? []).map(Number), p: Point[] = []; for (let i = 0; i + 1 < n.length; i += 2) p.push([n[i], n[i + 1]]); return { c: c as Step['c'], p }; });
}
const short = (n: number) => String(+n.toFixed(2));
export const written = (list: Step[]) => list.map(({ c, p }) => c + p.map(([x, y]) => `${short(x)} ${short(y)}`).join(' ')).join('');
/** The outlines that a path consists of: its outer edges and its holes. */
export const outlines = (d: string): string[] => d.match(/M[^M]*/g) ?? [];
/** The same path after a move, with its positions changed instead of a matrix. */
export const moved = (d: string, m: Matrix): string => written(steps(d).map((s) => ({ c: s.c, p: s.p.map((q) => place(m, q)) })));

const polygons = new Map<string, Point[][]>();
/** Outlines as corners close enough together to count as the curve. */
export function polygon(d: string): Point[][] {
  const known = polygons.get(d);
  if (known) return known;
  const all: Point[][] = [];
  let now: Point[] = [];
  for (const { c, p } of steps(d)) {
    if (c === 'M') all.push((now = [p[0]]));
    else if (c === 'L') now.push(...p);
    else if (c === 'C') for (let i = 0; i + 2 < p.length; i += 3) {
      const a = now.at(-1)!, [q, r, s] = p.slice(i, i + 3);
      for (let k = 1; k <= 8; k++) { const t = k / 8, u = 1 - t; now.push([0, 1].map((j) => u * u * u * a[j] + 3 * u * u * t * q[j] + 3 * u * t * t * r[j] + t * t * t * s[j]) as Point); }
    }
  }
  if (polygons.size > 4000) polygons.clear();
  polygons.set(d, all);
  return all;
}
export const area = (ring: Point[]) => Math.abs(ring.reduce((n, [x, y], i) => { const [u, v] = ring[(i + 1) % ring.length]; return n + x * v - u * y; }, 0)) / 2;
export function inside(rings: Point[][], [x, y]: Point): boolean {
  let on = false;
  for (const r of rings) for (let i = 0, j = r.length - 1; i < r.length; j = i++) if (r[i][1] > y !== r[j][1] > y && x < ((r[j][0] - r[i][0]) * (y - r[i][1])) / (r[j][1] - r[i][1]) + r[i][0]) on = !on;
  return on;
}
/** The smallest upright box around elements, or undefined when there are none. */
export function boxOf(items: readonly LogoItem[]): Box | undefined {
  let [l, t, r, b] = [Infinity, Infinity, -Infinity, -Infinity];
  for (const i of items) for (const ring of polygon(i.d)) for (const q of ring) { const [x, y] = place(i.at, q); l = Math.min(l, x); r = Math.max(r, x); t = Math.min(t, y); b = Math.max(b, y); }
  return r >= l ? { x: l, y: t, width: r - l, height: b - t } : undefined;
}

// Changes that need geometry
/** Cuts an element out of the one it lies on. Undefined when it does not lie on a single one. */
export function cutOut(items: readonly LogoItem[], id: number): LogoItem[] | undefined {
  const at = items.findIndex((i) => i.id === id), one = items[at];
  if (!one) return undefined;
  const rings = polygon(one.d).map((r) => r.map((q) => place(one.at, q)));
  for (let k = at - 1; k >= 0; k--) {
    const below = items[k], back = inverse(below.at), shape = polygon(below.d);
    if (below.hidden) continue;
    const on = rings.flat().filter((q) => inside(shape, place(back, q))).length, all = rings.flat().length;
    if (!on) continue;
    if (on < all) return undefined;
    // Only the outer edge: what shows through the holes of the element stays as it is.
    return items.filter((i) => i !== one).map((i) => (i === below ? { ...i, d: i.d + moved(one.d, times(back, one.at)) } : i));
  }
  return undefined;
}
const holesOf = (d: string) => { const all = outlines(d), rings = all.map((o) => polygon(o)[0]); return all.map((o, i) => ({ o, hole: rings.filter((r, k) => k !== i && area(r) > area(rings[i]) && inside([r], rings[i][0])).length % 2 === 1 })); };
export const hasHoles = (i: LogoItem): boolean => outlines(i.d).length > 1 && holesOf(i.d).some((h) => h.hole);
/** Turns the holes of an element into elements of their own, in the colour that shows through them. */
export function fillHoles(items: readonly LogoItem[], id: number): LogoItem[] {
  const at = items.findIndex((i) => i.id === id), one = items[at], parts = holesOf(one.d);
  let next = Math.max(...items.map((i) => i.id)) + 1;
  const fresh = parts.filter((p) => p.hole).map(({ o }): LogoItem => {
    const ring = polygon(o)[0], box = boxOf([{ ...one, d: o }])!, middle: Point = [box.x + box.width / 2, box.y + box.height / 2], spot = inside([ring], place(inverse(one.at), middle)) ? middle : place(one.at, ring[0]);
    const seen = items.slice(0, at).reverse().find((i) => !i.hidden && inside(polygon(i.d), place(inverse(i.at), spot)));
    return { id: next++, name: `${one.name} (inside)`, d: o, at: one.at, opacity: 1, fill: { kind: 'solid', color: seen?.fill.kind === 'solid' ? seen.fill.color : '#ffffff' } };
  });
  return [...items.slice(0, at), { ...one, d: parts.filter((p) => !p.hole).map((p) => p.o).join('') }, ...fresh, ...items.slice(at + 1)];
}

/** Only the elements, without the empty space around them. */
export function cropped(logo: Logo): Logo {
  const seen = logo.items.filter((i) => !i.hidden), box = boxOf(seen);
  if (!box) return logo;
  const width = Math.max(1, Math.ceil(box.width)), height = Math.max(1, Math.ceil(box.height)), by = shift((width - box.width) / 2 - box.x, (height - box.height) / 2 - box.y);
  return { width, height, items: seen.map((i) => ({ ...i, at: times(by, i.at) })) };
}

// Colours
export const colorsOf = (f: LogoFill): string[] => (f.kind === 'solid' ? [f.color] : f.kind === 'gradient' ? f.stops.map((s) => s.color) : []);
/** Every colour of the logo, the most used first. */
export function palette(items: readonly LogoItem[]): string[] {
  const count = new Map<string, number>();
  for (const i of items) if (!i.hidden) for (const c of new Set(colorsOf(i.fill))) count.set(c, (count.get(c) ?? 0) + 1);
  return [...count].sort((a, b) => b[1] - a[1]).map(([c]) => c);
}
export function recolored(f: LogoFill, from: string, to: string): LogoFill {
  if (f.kind === 'solid') return f.color === from ? { ...f, color: to } : f;
  if (f.kind === 'gradient') return f.stops.some((s) => s.color === from) ? { ...f, stops: f.stops.map((s) => (s.color === from ? { ...s, color: to } : s)) } : f;
  return f;
}

// SVG. Each element is one line of a fixed form, so that a file made by Docly can be opened again with all its elements.
const escaped = (s: string) => s.replace(/[&<>"\n\r]/g, (c) => `&#${c.charCodeAt(0)};`), plain = (s: string) => s.replace(/&#(\d+);/g, (_, n) => String.fromCharCode(+n));
const num = (n: number) => String(+n.toFixed(4));
function line(i: LogoItem): string {
  const f = i.fill, about = `data-id="${i.id}" data-name="${escaped(i.name)}"${i.group ? ` data-group="${i.group}"` : ''} transform="matrix(${i.at.map(num).join(' ')})" opacity="${num(i.opacity)}"${i.hidden ? ' display="none"' : ''}`;
  if (f.kind === 'solid') return `<path ${about} fill="${f.color}" fill-rule="evenodd" d="${i.d}"/>`;
  if (f.kind === 'gradient') return `<g ${about}><linearGradient id="g${i.id}" gradientUnits="userSpaceOnUse" x1="${num(f.from[0])}" y1="${num(f.from[1])}" x2="${num(f.to[0])}" y2="${num(f.to[1])}">${f.stops.map((s) => `<stop offset="${num(s.at)}" stop-color="${s.color}"/>`).join('')}</linearGradient><path fill="url(#g${i.id})" fill-rule="evenodd" d="${i.d}"/></g>`;
  return `<g ${about}><clipPath id="c${i.id}"><path clip-rule="evenodd" d="${i.d}"/></clipPath><image clip-path="url(#c${i.id})" x="${num(f.x)}" y="${num(f.y)}" width="${num(f.width)}" height="${num(f.height)}" preserveAspectRatio="none" href="${f.image}"/></g>`;
}
const MARK = 'data-docly="logo-1"';
/** `width`: size of the picture on a page, when it differs from the drawing. */
export function toSvg(logo: Logo, width = logo.width): string {
  return `<svg xmlns="http://www.w3.org/2000/svg" ${MARK} viewBox="0 0 ${num(logo.width)} ${num(logo.height)}" width="${num(width)}" height="${num((width * logo.height) / logo.width)}">\n${logo.items.map((i) => `${line(i)}\n`).join('')}</svg>\n`;
}
/** The elements of a file that Docly made, or undefined for any other SVG, also one that was changed by another program. */
export function fromSvg(text: string): Logo | undefined {
  const head = /^<svg [^>]*?data-docly="logo-1" viewBox="0 0 ([\d.]+) ([\d.]+)"/.exec(text);
  if (!head) return undefined;
  const items = text.split('\n').slice(1, -2).map((l): LogoItem | undefined => {
    const a = /data-id="(\d+)" data-name="([^"]*)"(?: data-group="(\d+)")? transform="matrix\(([^)]*)\)" opacity="([\d.]+)"( display="none")?/.exec(l), d = / d="([^"]*)"/.exec(l)?.[1];
    if (!a || d === undefined) return undefined;
    const line = /x1="([^"]*)" y1="([^"]*)" x2="([^"]*)" y2="([^"]*)"/.exec(l), image = /<image [^>]*? x="([^"]*)" y="([^"]*)" width="([^"]*)" height="([^"]*)"[^>]*? href="([^"]*)"/.exec(l);
    const fill: LogoFill = image ? { kind: 'picture', x: +image[1], y: +image[2], width: +image[3], height: +image[4], image: image[5] }
      : line ? { kind: 'gradient', from: [+line[1], +line[2]], to: [+line[3], +line[4]], stops: [...l.matchAll(/offset="([^"]*)" stop-color="([^"]*)"/g)].map(([, at, color]) => ({ at: +at, color })) }
      : { kind: 'solid', color: / fill="([^"]*)"/.exec(l)?.[1] ?? '' };
    return { id: +a[1], name: plain(a[2]), d, at: a[4].split(' ').map(Number) as Matrix, opacity: +a[5], fill, ...(a[3] ? { group: +a[3] } : {}), ...(a[6] ? { hidden: true as const } : {}) };
  });
  const logo = { width: +head[1], height: +head[2], items: items as LogoItem[] };
  return items.every(Boolean) && isLogo(logo) && toSvg(logo) === text ? logo : undefined;
}

const number = (n: unknown): n is number => typeof n === 'number' && Number.isFinite(n) && Math.abs(n) < 1e7;
const isFill = (f: LogoFill): boolean => (f?.kind === 'solid' ? isColor(f.color)
  : f?.kind === 'gradient' ? [f.from, f.to].every((p) => Array.isArray(p) && p.length === 2 && p.every(number)) && Array.isArray(f.stops) && f.stops.length > 1 && f.stops.length <= 16 && f.stops.every((s) => number(s?.at) && s.at >= 0 && s.at <= 1 && isColor(s.color))
  : f?.kind === 'picture' && [f.x, f.y, f.width, f.height].every(number) && typeof f.image === 'string' && isPngData(f.image) && /^[\w+/=:;,]+$/.test(f.image));
/** Nothing unexpected may get into a file, or into the interface. */
export function isLogo(l: Logo): boolean {
  return !!l && [l.width, l.height].every((n) => number(n) && n >= 1 && n <= 100_000) && Array.isArray(l.items) && l.items.length <= MAX_ITEMS && new Set(l.items.map((i) => i?.id)).size === l.items.length
    && l.items.every((i) => Number.isInteger(i.id) && i.id >= 0 && typeof i.name === 'string' && typeof i.d === 'string' && /^(M[-\d. ]+(?:[LC][-\d. ]+)*Z)*$/.test(i.d) && number(i.opacity) && i.opacity >= 0 && i.opacity <= 1
      && Array.isArray(i.at) && i.at.length === 6 && i.at.every(number) && (i.group === undefined || (Number.isInteger(i.group) && i.group > 0)) && (i.hidden === undefined || i.hidden === true) && isFill(i.fill));
}
