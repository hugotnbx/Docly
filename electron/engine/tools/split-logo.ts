import sharp, { type Sharp } from 'sharp';
import type { Logo, LogoDetail, LogoFill, LogoItem, Point } from '../../../shared/contracts';
import { UNMOVED } from '../../../shared/logo';
import { breathe } from '../core/operation';
import { DoclyError } from '../core/errors';
import { contours, smooth } from './trace';

/** Longest side while looking for elements. Smaller pictures are enlarged, which brings out thin lines. */
const LARGE = 1600, SMALL = 900;
/** `step`: change from one pixel to the next that counts as an edge. `same`: areas this similar are one. `least`: smallest element, as a share of the picture. */
const DETAIL: Record<LogoDetail, { step: number; same: number; least: number; most: number }> = {
  1: { step: 0.055, same: 0.14, least: 4e-4, most: 40 }, 2: { step: 0.04, same: 0.09, least: 1.5e-4, most: 100 }, 3: { step: 0.028, same: 0.055, least: 5e-5, most: 250 },
  4: { step: 0.018, same: 0.035, least: 2.5e-5, most: 500 }, 5: { step: 0.011, same: 0.02, least: 1.2e-5, most: 900 },
};
const EMPTY = 0, OPEN = -1;
const hex = (c: ArrayLike<number>) => `#${[0, 1, 2].map((i) => Math.max(0, Math.min(255, Math.round(c[i]))).toString(16).padStart(2, '0')).join('')}`;
const linear = Float32Array.from({ length: 256 }, (_, i) => { const v = i / 255; return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; });
/** A colour as the eye compares it (OKLab): equal distances look equally different. */
export function eye(r: number, g: number, b: number): [number, number, number] {
  const [x, y, z] = [linear[Math.round(r)], linear[Math.round(g)], linear[Math.round(b)]];
  const l = Math.cbrt(0.4122214708 * x + 0.5363325363 * y + 0.0514459929 * z), m = Math.cbrt(0.2119034982 * x + 0.6806995451 * y + 0.1073969566 * z), s = Math.cbrt(0.0883024619 * x + 0.2817188376 * y + 0.6299787005 * z);
  return [0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s, 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s, 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s];
}

/** Makes a picture larger, with soft steps between its pixels. sharp shifts it by half a pixel when it does this. */
function enlarged(src: Uint8Array, W: number, H: number, w: number, h: number): Uint8Array {
  const out = new Uint8Array(w * h * 4), place = (long: number, of: number) => Array.from({ length: long }, (_, i) => { const p = Math.max(0, Math.min(of - 1, ((i + 0.5) * of) / long - 0.5)), a = Math.floor(p); return { a, b: Math.min(of - 1, a + 1), t: p - a }; }), xs = place(w, W), ys = place(h, H);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const X = xs[x], Y = ys[y], o = (y * w + x) * 4; let [r, g, b, al] = [0, 0, 0, 0];
    for (const [j, k] of [[(Y.a * W + X.a) * 4, (1 - Y.t) * (1 - X.t)], [(Y.a * W + X.b) * 4, (1 - Y.t) * X.t], [(Y.b * W + X.a) * 4, Y.t * (1 - X.t)], [(Y.b * W + X.b) * 4, Y.t * X.t]]) { const q = src[j + 3] * k; r += src[j] * q; g += src[j + 1] * q; b += src[j + 2] * q; al += q; }
    if (al > 0) { out[o] = Math.round(r / al); out[o + 1] = Math.round(g / al); out[o + 2] = Math.round(b / al); out[o + 3] = Math.round(al); }
  }
  return out;
}

interface Area { id: number; size: number; n: number; rgba: number[]; lab: number[]; x0: number; y0: number; x1: number; y1: number }

export async function splitLogo(image: { frame(i: number): Sharp; width: number; height: number }, detail: LogoDetail): Promise<Logo> {
  const rule = DETAIL[detail], longest = Math.max(image.width, image.height), k = longest > LARGE ? LARGE / longest : longest < SMALL ? Math.min(4, SMALL / longest) : 1;
  const w = Math.max(1, Math.round(image.width * k)), h = Math.max(1, Math.round(image.height * k)), srgb = image.frame(0).toColourspace('srgb'), raw = await (k < 1 ? srgb.resize(w, h, { fit: 'fill' }) : srgb).ensureAlpha().raw().toBuffer(), px = k > 1 ? enlarged(raw, image.width, image.height, w, h) : raw;
  const n = w * h, lab = new Float32Array(n * 3), label = new Int32Array(n).fill(OPEN), around = [-1, 1, -w, w];
  // Drawing programs often leave a half see-through line along the sides of a picture. It belongs to what lies beside it.
  const side = (i: number, by: number) => { const j = i + by; if (px[i * 4 + 3] > 8 && px[i * 4 + 3] < px[j * 4 + 3]) px.copyWithin(i * 4, j * 4, j * 4 + 4); };
  if (w > 2 && h > 2) { for (let x = 0; x < w; x++) { side(x, w); side(n - w + x, -w); } for (let y = 0; y < h; y++) { side(y * w, 1); side(y * w + w - 1, -1); } }
  for (let i = 0; i < n; i++) { if (px[i * 4 + 3] < 8) { label[i] = EMPTY; continue; } const c = eye(px[i * 4], px[i * 4 + 1], px[i * 4 + 2]); lab.set(c, i * 3); }
  /** Difference between two pixels, where see-through ones differ by how much they show. */
  const differ = (i: number, j: number) => {
    const a = px[i * 4 + 3] / 255, b = px[j * 4 + 3] / 255, m = Math.min(a, b), l = lab[i * 3] - lab[j * 3], u = lab[i * 3 + 1] - lab[j * 3 + 1], v = lab[i * 3 + 2] - lab[j * 3 + 2];
    return Math.sqrt((l * l + u * u + v * v) * m * m + (a - b) * (a - b));
  };
  const near = (i: number, d: number) => { const j = i + d; return j >= 0 && j < n && !((d === 1 || d === -1) && ((i / w) | 0) !== ((j / w) | 0)) ? j : -1; };

  // 1. Areas without a sudden change in them. A gradient is one area.
  // Only pixels that look like all of their neighbours count: at the top of a circle, a row of blurred pixels leads from one colour to the other in tiny steps.
  const flat = new Uint8Array(n).fill(1);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const i = y * w + x;
    for (const [u, v] of [[1, 0], [0, 1], [1, 1], [-1, 1]]) if (x + u >= 0 && x + u < w && y + v < h) { const j = i + v * w + u; if (label[i] === EMPTY || label[j] === EMPTY ? label[i] !== label[j] : differ(i, j) >= rule.step) flat[i] = flat[j] = 0; }
  }
  const root = Int32Array.from({ length: n }, (_, i) => i), find = (r: Int32Array, i: number) => { while (r[i] !== i) i = r[i] = r[r[i]]; return i; }, sizes = new Map<number, number>();
  for (let i = 0; i < n; i++) if (flat[i] && label[i] === OPEN) for (const d of [1, w]) { const j = near(i, d); if (j >= 0 && flat[j] && label[j] === OPEN) { const a = find(root, i), b = find(root, j); if (a !== b) root[b] = a; } }
  for (let i = 0; i < n; i++) if (flat[i] && label[i] === OPEN) { const r = find(root, i); sizes.set(r, (sizes.get(r) ?? 0) + 1); }
  const numbers = new Map<number, number>(); let count = 0;
  for (let i = 0; i < n; i++) if (flat[i] && label[i] === OPEN) { const r = find(root, i); if (sizes.get(r)! < (k > 1.5 ? 16 : 6)) continue; let id = numbers.get(r); if (!id) numbers.set(r, (id = ++count)); label[i] = id; }
  /** Pixels that show the true colour of their area. */
  const pure = new Uint8Array(n); for (let i = 0; i < n; i++) if (label[i] > 0) pure[i] = 1;
  await breathe();

  // 2. Thin lines: pixels that are no mix of the areas next to them.
  const size = new Int32Array(count + 1), near1 = k > 1.5 ? 5 : 3; for (let i = 0; i < n; i++) if (label[i] > 0) size[label[i]]++;
  const mixed = (i: number, least = 0, own = -9): number => {
    const x = i % w, y = (i / w) | 0, seen: number[] = [], who: number[] = [], a = px[i * 4 + 3] / 255, p = [0, 1, 2].map((c) => (px[i * 4 + c] / 255) * a).concat(a);
    for (let r = 1; r <= near1 && who.length < 4; r++) for (let v = -r; v <= r; v++) for (let u = -r; u <= r; u++) {
      if (Math.max(Math.abs(u), Math.abs(v)) !== r || x + u < 0 || x + u >= w || y + v < 0 || y + v >= h) continue;
      const j = i + v * w + u; if (label[j] !== OPEN && label[j] !== own && (label[j] === EMPTY || size[label[j]] >= least) && !who.includes(label[j])) { who.push(label[j]); seen.push(j); }
    }
    const at = seen.map((j) => { const b = label[j] === EMPTY ? 0 : px[j * 4 + 3] / 255; return [0, 1, 2].map((c) => (px[j * 4 + c] / 255) * b).concat(b); });
    let best = seen.length || own >= 0 ? Infinity : 0;
    for (let s = 0; s < at.length; s++) for (let t = own < 0 ? s : s + 1; t < at.length; t++) {
      const d = at[t].map((q, c) => q - at[s][c]), long = d.reduce((m, q) => m + q * q, 0), f = long ? Math.max(0, Math.min(1, d.reduce((m, q, c) => m + q * (p[c] - at[s][c]), 0) / long)) : 0;
      if (own >= 0 && (f < 0.15 || f > 0.85)) continue; // Simply the same colour as one of them.
      best = Math.min(best, Math.hypot(...p.map((q, c) => q - at[s][c] - d[c] * f)));
    }
    return best;
  };
  // A narrow area whose colour lies between two larger ones beside it is only the blurred edge of these.
  const samples = new Map<number, number[]>(); for (let i = 0; i < n; i++) { const id = label[i]; if (id > 0 && size[id] < n * 0.004) { const l = samples.get(id); if (!l) samples.set(id, [i]); else if (l.length < 40 && i % Math.ceil(size[id] / 40) === 0) l.push(i); } }
  const blurred = new Set([...samples].filter(([id, l]) => l.filter((i) => mixed(i, size[id] * 1.5, id) < 0.05).length > l.length * 0.6).map(([id]) => id));
  for (let i = 0; i < n; i++) if (blurred.has(label[i])) { label[i] = OPEN; pure[i] = 0; }
  const strange = new Float32Array(n), least = Math.max(12, Math.round(rule.least * n));
  for (let i = 0; i < n; i++) if (label[i] === OPEN) { const m = mixed(i); if (m > 0.16) strange[i] = m; }
  await breathe();
  const stack: number[] = [];
  for (let s = 0; s < n; s++) {
    if (!strange[s] || label[s] !== OPEN) continue;
    const group: number[] = []; stack.push(s); label[s] = -2;
    while (stack.length) { const i = stack.pop()!; group.push(i); for (let v = -1; v <= 1; v++) for (let u = -1; u <= 1; u++) { const x = (i % w) + u, j = i + v * w + u; if (x >= 0 && x < w && j >= 0 && j < n && label[j] === OPEN && strange[j] && differ(i, j) < 0.35) { label[j] = -2; stack.push(j); } } }
    const top = group.reduce((m, i) => Math.max(m, strange[i]), 0), keep = group.length >= Math.min(least, 60) ? group.filter((i) => strange[i] > top * 0.45) : [];
    for (const i of group) label[i] = -3;
    if (keep.length) { count++; for (const i of keep) { label[i] = count; if (strange[i] > top * 0.9) pure[i] = 1; } }
  }
  for (let i = 0; i < n; i++) if (label[i] < 0) label[i] = OPEN;

  // 3. Each pixel in between belongs to the area nearby that it looks like most, and is added once that area has grown up to it.
  const wish = new Int32Array(n), like = new Float32Array(n), close = k > 1.5 ? 6 : 4, reach = 12, ring: [number, number][] = [];
  for (let v = -reach; v <= reach; v++) for (let u = -reach; u <= reach; u++) if (u || v) ring.push([u, v]);
  ring.sort((p, q) => Math.hypot(...p) - Math.hypot(...q));
  const waiting: number[] = [];
  for (let i = 0; i < n; i++) {
    if (label[i] !== OPEN) continue;
    const x = i % w, y = (i / w) | 0, seen: number[] = []; let best = Infinity, who = OPEN;
    for (const [u, v] of ring) { if (best < 0.12 && u * u + v * v > close * close) break; const X = x + u, Y = y + v; if (X < 0 || X >= w || Y < 0 || Y >= h) continue; const j = Y * w + X, id = label[j]; if (id === OPEN || seen.includes(id)) continue; seen.push(id); const d = id === EMPTY ? px[i * 4 + 3] / 255 : differ(i, j); if (d < best) { best = d; who = id; } }
    wish[i] = who; like[i] = best; waiting.push(i);
  }
  const grow = (wanted: boolean) => {
    let edge = waiting.filter((i) => label[i] === OPEN);
    for (;;) {
      const found = edge.map((i) => { for (const d of around) { const j = near(i, d); if (j >= 0 && label[j] !== OPEN && (!wanted || label[j] === wish[i])) return label[j]; } return OPEN; });
      const later = new Set<number>(); let any = false;
      edge.forEach((i, q) => { if (found[q] !== OPEN) { label[i] = found[q]; any = true; } });
      if (!any) return;
      edge.forEach((i, q) => { if (found[q] !== OPEN) for (const d of around) { const j = near(i, d); if (j >= 0 && label[j] === OPEN) later.add(j); } });
      edge = [...later];
    }
  };
  grow(true);
  // What is left and looks like an area that it does not touch is an island, such as the inside of an “8”.
  for (const s of waiting) {
    if (label[s] !== OPEN || wish[s] <= EMPTY) continue;
    const group: number[] = [], id = wish[s]; stack.push(s); label[s] = -2;
    while (stack.length) { const i = stack.pop()!; group.push(i); for (const d of around) { const j = near(i, d); if (j >= 0 && label[j] === OPEN && wish[j] === id) { label[j] = -2; stack.push(j); } } }
    const best = Math.min(...group.map((i) => like[i])), real = group.length >= 6 && best < 0.12;
    if (real) count++;
    for (const i of group) { label[i] = real ? count : -3; if (real && like[i] < best + 0.05) pure[i] = 1; }
  }
  for (const i of waiting) if (label[i] === -3) label[i] = OPEN;
  grow(false);
  await breathe();
  if (!count) throw new DoclyError('empty', 'Nothing was found in this picture.', 'It looks empty or has a single colour.');

  // 4. Areas that are too small or too similar join a neighbour.
  const areas = Array.from({ length: count + 1 }, (_, id): Area => ({ id, size: 0, n: 0, rgba: [0, 0, 0, 0], lab: [0, 0, 0], x0: w, y0: h, x1: 0, y1: 0 })), border = areas.map(() => new Map<number, number>());
  const measure = () => {
    for (const a of areas) { a.size = a.n = 0; a.rgba.fill(0); a.lab.fill(0); border[a.id].clear(); }
    for (let i = 0; i < n; i++) { const a = areas[label[i]]; a.size++; if (pure[i]) { a.n++; for (let c = 0; c < 4; c++) a.rgba[c] += px[i * 4 + c]; for (let c = 0; c < 3; c++) a.lab[c] += lab[i * 3 + c]; } }
    for (let i = 0; i < n; i++) for (const d of [1, w]) { const j = near(i, d); if (j < 0 || label[j] === label[i]) continue; for (const [a, b] of [[label[i], label[j]], [label[j], label[i]]]) border[a].set(b, (border[a].get(b) ?? 0) + 1); }
  };
  measure();
  const into = Int32Array.from(areas, (_, i) => i), mean = (a: Area, c: number) => a.lab[c] / (a.n || 1), apart = (a: Area, b: Area) => Math.hypot(...[0, 1, 2].map((c) => mean(a, c) - mean(b, c)), (a.rgba[3] / (a.n || 1) - b.rgba[3] / (b.n || 1)) / 255);
  const join = (a: number, b: number, mix: boolean) => { // a disappears into b
    into[a] = b; areas[b].size += areas[a].size;
    if (mix) { areas[b].n += areas[a].n; areas[a].rgba.forEach((v, c) => (areas[b].rgba[c] += v)); areas[a].lab.forEach((v, c) => (areas[b].lab[c] += v)); }
    for (const [c, long] of border[a]) { border[c].delete(a); if (c === b) continue; border[b].set(c, (border[b].get(c) ?? 0) + long); border[c].set(b, (border[c].get(b) ?? 0) + long); }
    border[a].clear();
  };
  const alive = () => areas.filter((a) => a.id && a.size && into[a.id] === a.id), closest = (a: Area) => { let best = -1, value = Infinity; for (const [b] of border[a.id]) { const d = b === EMPTY ? 0.8 : apart(a, areas[b]); if (d < value) { value = d; best = b; } } return { best, value }; };
  const unmix = new Set<number>(); // Small bits that changed hands do not show the colour of their new area.
  for (const a of alive().sort((x, y) => x.size - y.size)) if (a.size < least) { const { best, value } = closest(a); if (best >= 0 && (a.size < Math.max(6, least / 5) || value < 0.25)) { unmix.add(a.id); join(a.id, best, false); } }
  for (let changed = true; changed; ) { changed = false; for (const a of alive().sort((x, y) => x.size - y.size)) { const { best, value } = closest(a); if (best > 0 && value < rule.same) { join(a.id, best, true); changed = true; } } }
  for (let left = alive(); left.length > rule.most; left = alive()) { const a = left.reduce((m, x) => (x.size < m.size ? x : m)), { best } = closest(a); if (best < 0) break; unmix.add(a.id); join(a.id, best, false); }
  const settle = () => { for (let i = 0; i < n; i++) { if (unmix.has(label[i])) pure[i] = 0; label[i] = find(into, label[i]); } unmix.clear(); };
  settle();
  /** Mean colour of an area, where see-through ones count as less. */
  const tint = (id: number): number[] => { const a = areas[id]; if (id === EMPTY || !a.n) return [0, 0, 0, 0]; const t = a.rgba[3] / a.n / 255; return [0, 1, 2].map((c) => (a.rgba[c] / a.n / 255) * t).concat(t); };
  const shown = (i: number): number[] => { const t = px[i * 4 + 3] / 255; return [0, 1, 2].map((c) => (px[i * 4 + c] / 255) * t).concat(t); };
  /** Where a colour lies on the way from b (0) to a (1), and how far beside that way. */
  const between = (p: number[], a: number[], b: number[]) => { const d = a.map((v, c) => v - b[c]), long = d.reduce((m, v) => m + v * v, 0), t = long < 1e-4 ? 0.5 : d.reduce((m, v, c) => m + v * (p[c] - b[c]), 0) / long; return { t, off: Math.hypot(...p.map((v, c) => v - b[c] - d[c] * t)) }; };
  // A thin strip between two areas, in a colour between theirs, is the blurred edge of these. JPG files are full of them.
  for (let round = 0; round < 3; round++) {
    measure();
    const strips = new Map<number, [number, number]>();
    for (const a of alive()) {
      const beside = [...border[a.id]].sort((p, q) => q[1] - p[1]), total = beside.reduce((m, [, v]) => m + v, 0); if (beside.length < 2 || (2 * a.size) / total > 3 * Math.max(1, k)) continue;
      const own = tint(a.id), small = a.size < least * 5, past = small ? 0.2 : 0.05, pairs = beside.slice(0, 4).flatMap(([p, v], i) => beside.slice(i + 1, 4).map(([q, u]) => ({ p, q, share: (u + v) / total, less: u / total })));
      const pair = pairs.find(({ p, q, share, less }) => { const { t, off } = between(own, tint(p), tint(q)); return share > 0.6 && less > 0.12 && !strips.has(p) && !strips.has(q) && t > -past && t < 1 + past && off < (small ? 0.3 : 0.16); });
      if (pair) strips.set(a.id, [pair.p, pair.q]);
    }
    if (!strips.size) break;
    waiting.length = 0;
    for (let i = 0; i < n; i++) { const pair = strips.get(label[i]); if (!pair) continue; wish[i] = between(shown(i), tint(pair[0]), tint(pair[1])).t > 0.5 ? pair[0] : pair[1]; label[i] = OPEN; pure[i] = 0; waiting.push(i); }
    grow(true); grow(false);
    for (const id of strips.keys()) into[id] = EMPTY;
    measure();
    for (const a of alive().sort((x, y) => x.size - y.size)) { const { best, value } = closest(a); if (best > 0 && value < rule.same) join(a.id, best, true); }
    settle();
  }
  measure();
  await breathe();

  // 5. One exact colour for areas that look the same.
  const list = alive().sort((a, b) => b.size - a.size), colors: { lab: number[]; hex: string }[] = [], color = new Map<number, string>();
  for (const a of list) {
    const c = [0, 1, 2].map((i) => mean(a, i)), known = colors.find((q) => Math.hypot(...q.lab.map((v, i) => v - c[i])) < 0.035);
    const own = known ?? { lab: c, hex: hex(a.rgba.map((v) => v / (a.n || 1))) };
    if (!known) colors.push(own);
    color.set(a.id, own.hex);
  }
  const box = () => { for (const a of areas) { a.x0 = w; a.y0 = h; a.x1 = a.y1 = 0; } for (let i = 0; i < n; i++) { const a = areas[label[i]], x = i % w, y = (i / w) | 0; if (x < a.x0) a.x0 = x; if (x > a.x1) a.x1 = x; if (y < a.y0) a.y0 = y; if (y > a.y1) a.y1 = y; } };
  box();
  const fills = fillsOf(list, color);

  /** The colour of an area near a pixel. In one that is not plain, that of its closest clear pixels. */
  const tints = areas.map((a) => tint(a.id)), here = (i: number, id: number): number[] => {
    if (id === EMPTY || fills.get(id)?.kind === 'solid') return tints[id];
    const x = i % w, y = (i / w) | 0, sum = [0, 0, 0, 0]; let m = 0;
    for (const [u, v] of ring) { const X = x + u, Y = y + v; if (X < 0 || X >= w || Y < 0 || Y >= h) continue; const j = Y * w + X; if (label[j] !== id || !pure[j]) continue; shown(j).forEach((q, c) => (sum[c] += q)); if (++m === 4) break; }
    return m ? sum.map((v) => v / m) : tints[id];
  };
  // A pixel on an edge belongs to the area that covers more of it.
  for (let round = 0, edge = Int32Array.from({ length: n }, (_, i) => i).filter((i) => !pure[i]); round < 3 * Math.max(1, k) + 2; round++) {
    const swap: [number, number][] = [];
    for (const i of edge) for (const d of around) {
      const j = near(i, d); if (j < 0 || label[j] === label[i]) continue;
      const { t, off } = between(shown(i), here(i, label[j]), here(i, label[i])); if (t > 0.5 && off < 0.25) { swap.push([i, label[j]]); break; }
    }
    if (!swap.length) break;
    const next = new Set<number>(); for (const [i, id] of swap) { label[i] = id; next.add(i); for (const d of around) { const j = near(i, d); if (j >= 0 && !pure[j]) next.add(j); } }
    edge = Int32Array.from(next);
  }
  measure(); box();

  // 6. What lies inside what. An element continues under the ones on top of it, so that these can be moved or deleted.
  const full = new Map<number, number>(), clear = (id: number) => id === EMPTY || areas[id].rgba[3] / (areas[id].n || 1) < 250;
  const surrounds = (a: Area): { inner: number[][]; outside: Set<number> } => {
    const x0 = a.x0 - 1, y0 = a.y0 - 1, W = a.x1 - a.x0 + 3, H = a.y1 - a.y0 + 3, state = new Uint8Array(W * H), outside = new Set<number>(), inner: number[][] = [];
    const real = (q: number) => { const x = (q % W) + x0, y = ((q / W) | 0) + y0; return x < 0 || y < 0 || x >= w || y >= h ? -1 : y * w + x; };
    for (let q = 0; q < W * H; q++) { const i = real(q); if (i >= 0 && label[i] === a.id) state[q] = 1; }
    const flood = (s: number, mark: number, each: (i: number) => void) => {
      const todo = [s]; state[s] = mark;
      while (todo.length) { const q = todo.pop()!, x = q % W, y = (q / W) | 0, i = real(q); if (i >= 0) each(i); for (let v = -1; v <= 1; v++) for (let u = -1; u <= 1; u++) { const t = q + v * W + u; if (x + u >= 0 && x + u < W && y + v >= 0 && y + v < H && !state[t]) { state[t] = mark; todo.push(t); } } }
    };
    flood(0, 2, () => {});
    for (let q = 0; q < W * H; q++) if (state[q] === 1) for (const d of [-1, 1, -W, W]) if (state[q + d] === 2) { const i = real(q + d); outside.add(i < 0 ? EMPTY : label[i]); }
    for (let q = 0; q < W * H; q++) if (!state[q]) { const hole: number[] = []; flood(q, 3, (i) => hole.push(i)); inner.push(hole); }
    return { inner, outside };
  };
  const holes = new Map<number, number[][]>();
  for (const a of list) {
    if (!a.size) continue;
    const { inner, outside } = surrounds(a), rest: number[][] = [], total = a.size + inner.reduce((m, q) => m + q.length, 0), [only] = outside;
    // The inside of an “O” belongs to what is around the letter. White text on a blue sign does not belong to the white page.
    const through = outside.size === 1 && only !== EMPTY && total < n * 0.08 ? inner.filter((q) => { const id = label[q[0]]; return id !== EMPTY && apart(areas[id], areas[only]) < 0.1 && fills.get(id)?.kind === 'solid' && q.every((i) => label[i] === id) && roundish(q); }) : [];
    for (const q of inner) if (through.length && through.length <= 2 && through.includes(q)) { const id = label[q[0]]; for (const i of q) label[i] = only; areas[only].size += q.length; areas[id].size = 0; } else rest.push(q);
    holes.set(a.id, rest); full.set(a.id, a.size + rest.reduce((m, q) => m + q.filter((i) => !clear(label[i])).length, 0));
  }
  /** Whether a shape has no deep bays: the inside of a letter does not. */
  function roundish(q: number[]): boolean {
    const rows = new Map<number, [number, number]>(); for (const i of q) { const x = i % w, y = (i / w) | 0, r = rows.get(y); if (!r) rows.set(y, [x, x]); else { r[0] = Math.min(r[0], x); r[1] = Math.max(r[1], x); } }
    const p = [...rows].sort((a, b) => a[0] - b[0]).flatMap(([y, [a, b]]): Point[] => [[a, y], [b + 1, y], [a, y + 1], [b + 1, y + 1]]).sort((a, b) => a[0] - b[0] || a[1] - b[1]), half = (l: Point[]) => { const o: Point[] = []; for (const s of l) { while (o.length > 1 && (o.at(-1)![0] - o.at(-2)![0]) * (s[1] - o.at(-2)![1]) - (o.at(-1)![1] - o.at(-2)![1]) * (s[0] - o.at(-2)![0]) <= 0) o.pop(); o.push(s); } return o.slice(0, -1); };
    const hull = [...half(p), ...half(p.reverse())], all = Math.abs(hull.reduce((m, [x, y], i) => { const [u, v] = hull[(i + 1) % hull.length]; return m + x * v - u * y; }, 0)) / 2;
    return q.length > all * 0.82;
  }
  const order = list.filter((a) => areas[a.id].size > 0).sort((a, b) => full.get(b.id)! - full.get(a.id)!), rank = new Map(order.map((a, i) => [a.id, i]));
  box();
  await breathe();

  // 7. Outlines
  const gone = new Set<number>(), items: LogoItem[] = [], out = 1 / k;
  const put = ([x, y]: Point) => `${+(x * out).toFixed(2)} ${+(y * out).toFixed(2)}`;
  const level = (i: number, id: number): number => {
    // How much of a pixel the area covers, from its colour between the two that meet here.
    let other = -1; for (const d of around) { const j = near(i, d); if (j >= 0 && (label[i] === id ? label[j] !== id : label[j] === id)) { other = label[i] === id ? label[j] : label[i]; break; } }
    const mine = label[i] === id;
    if (other < 0) return mine ? 1 : 0;
    const t = Math.max(0, Math.min(1, between(shown(i), here(i, id), here(i, other)).t));
    return mine ? Math.max(0.52, t) : Math.min(0.48, t);
  };
  for (const a of order) {
    if (gone.has(a.id)) continue;
    const mine = rank.get(a.id)!, x0 = Math.max(0, a.x0 - 2), y0 = Math.max(0, a.y0 - 2), W = Math.min(w - 1, a.x1 + 2) - x0 + 1, H = Math.min(h - 1, a.y1 + 2) - y0 + 1, value = new Float32Array(W * H), solid = new Uint8Array(W * H);
    const spot = (i: number) => (((i / w) | 0) - y0) * W + (i % w) - x0;
    for (const q of holes.get(a.id)!) for (const i of q) if (!clear(label[i])) solid[spot(i)] = 1;
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) { const i = (y + y0) * w + x + x0; value[y * W + x] = solid[y * W + x] ? 1 : level(i, a.id); }
    // A little further under the neighbours that are drawn later, so that no gap shows between them.
    for (let round = 0; round < 2; round++) {
      const more: number[] = [];
      for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
        const q = y * W + x, i = (y + y0) * w + x + x0, id = label[i]; if (value[q] > 0.5 || id === a.id || clear(id) || (rank.get(id) ?? -1) < mine) continue;
        if ((x && value[q - 1] > 0.5) || (x < W - 1 && value[q + 1] > 0.5) || (y && value[q - W] > 0.5) || (y < H - 1 && value[q + W] > 0.5)) more.push(q);
      }
      for (const q of more) value[q] = 1;
    }
    // Pixels beside an upper neighbour are full: the edge there is the one of the neighbour.
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) { const q = y * W + x, i = (y + y0) * w + x + x0; if (label[i] === a.id && value[q] < 1 && around.every((d) => { const j = near(i, d); return j < 0 || label[j] === a.id || (!clear(label[j]) && (rank.get(label[j]) ?? -1) > mine); })) value[q] = 1; }
    const d = contours(value, W, H).filter((r) => r.length > 5).map((r) => smooth(r.map(([x, y]): Point => [x + x0, y + y0]), put, k)).join('');
    if (!d) continue;
    const fill = resized(fills.get(a.id)!, out), edges = [a.x0 === 0, a.y0 === 0, a.x1 === w - 1, a.y1 === h - 1].filter(Boolean).length;
    const name = !items.length && edges === 4 && full.get(a.id)! > n * 0.5 ? 'Background' : `Shape ${items.length + Number(items[0]?.name !== 'Background')}`, alpha = a.rgba[3] / (a.n || 1) / 255;
    items.push({ id: items.length + 1, name, d, at: UNMOVED, fill, opacity: alpha > 0.98 || fill.kind === 'picture' ? 1 : +alpha.toFixed(3) });
    if (items.length % 20 === 0) await breathe();
  }
  for (const i of items) if (i.fill.kind === 'picture') i.fill = { ...i.fill, image: await pixels(order.find((a) => fills.get(a.id) === sources.get(i.fill))!) };
  return { width: image.width, height: image.height, items };

  function resized(f: LogoFill, s: number): LogoFill {
    const r: LogoFill = f.kind === 'gradient' ? { ...f, from: [f.from[0] * s, f.from[1] * s], to: [f.to[0] * s, f.to[1] * s] } : f.kind === 'picture' ? { ...f, x: f.x * s, y: f.y * s, width: f.width * s, height: f.height * s } : f;
    sources.set(r, f);
    return r;
  }
  /** One colour, or a gradient in one direction, or else the pixels themselves. */
  function fillsOf(list: Area[], color: Map<number, string>): Map<number, LogoFill> {
    const sum = new Map(list.map((a) => [a.id, new Float64Array(20)])), fills = new Map<number, LogoFill>();
    // Per colour c: sums of c, c², c·x and c·y. Then the sums of x, y, x², y², xy, of the opacity and of its square.
    for (let i = 0; i < n; i++) {
      const s = pure[i] ? sum.get(label[i]) : undefined; if (!s) continue;
      const x = i % w, y = (i / w) | 0, al = px[i * 4 + 3]; for (let c = 0; c < 3; c++) { const v = px[i * 4 + c]; s[c * 4] += v; s[c * 4 + 1] += v * v; s[c * 4 + 2] += v * x; s[c * 4 + 3] += v * y; }
      s[12] += x; s[13] += y; s[14] += x * x; s[15] += y * y; s[16] += x * y; s[17] += al; s[18] += al * al; s[19]++;
    }
    const ways = new Map<number, { u: Point; lo: number; hi: number; bins: Float64Array; off: number; n: number }>();
    for (const a of list) {
      const s = sum.get(a.id)!, m = s[19] || 1, spread = [0, 1, 2].reduce((t, c) => t + s[c * 4 + 1] / m - (s[c * 4] / m) ** 2, 0), veil = s[18] / m - (s[17] / m) ** 2;
      const same: LogoFill = { kind: 'solid', color: color.get(a.id)! }, whole: LogoFill = { kind: 'picture', x: a.x0, y: a.y0, width: a.x1 - a.x0 + 1, height: a.y1 - a.y0 + 1, image: '' };
      if (Math.sqrt(Math.max(0, veil)) > 14) { fills.set(a.id, whole); continue; }
      // In thin shapes such as letters, a change of colour is mostly noise.
      const thin = (2 * a.size) / ([...border[a.id].values()].reduce((m, v) => m + v, 0) || 1) < 8 * Math.max(1, k);
      if (Math.sqrt(Math.max(0, spread)) < (thin ? 30 : 9) || a.n < 40) { fills.set(a.id, same); continue; }
      const xx = s[14] / m - (s[12] / m) ** 2, yy = s[15] / m - (s[13] / m) ** 2, xy = s[16] / m - (s[12] * s[13]) / m / m, det = xx * yy - xy * xy;
      let [gxx, gxy, gyy] = [0, 0, 0];
      if (det > 1e-6) for (let c = 0; c < 3; c++) { const cx = s[c * 4 + 2] / m - (s[c * 4] * s[12]) / m / m, cy = s[c * 4 + 3] / m - (s[c * 4] * s[13]) / m / m, gx = (cx * yy - cy * xy) / det, gy = (cy * xx - cx * xy) / det; gxx += gx * gx; gxy += gx * gy; gyy += gy * gy; }
      const turn = 0.5 * Math.atan2(2 * gxy, gxx - gyy), u: Point = [Math.cos(turn), Math.sin(turn)], ends = [[a.x0, a.y0], [a.x1, a.y0], [a.x0, a.y1], [a.x1, a.y1]].map(([x, y]) => x * u[0] + y * u[1]);
      fills.set(a.id, whole); ways.set(a.id, { u, lo: Math.min(...ends), hi: Math.max(...ends), bins: new Float64Array(BINS * 4), off: 0, n: 0 });
    }
    const along = (q: { u: Point; lo: number; hi: number }, i: number) => Math.max(0, Math.min(1, ((i % w) * q.u[0] + ((i / w) | 0) * q.u[1] - q.lo) / (q.hi - q.lo || 1)));
    for (let i = 0; i < n; i++) { const q = pure[i] ? ways.get(label[i]) : undefined; if (!q) continue; const b = Math.min(BINS - 1, Math.floor(along(q, i) * BINS)) * 4; for (let c = 0; c < 3; c++) q.bins[b + c] += px[i * 4 + c]; q.bins[b + 3]++; }
    const stops = new Map<number, { at: number; c: number[] }[]>();
    for (const [id, q] of ways) {
      const all: { at: number; c: number[] }[] = []; for (let b = 0; b < BINS; b++) { const m = q.bins[b * 4 + 3]; if (m > 3) all.push({ at: (b + 0.5) / BINS, c: [0, 1, 2].map((c) => q.bins[b * 4 + c] / m) }); }
      stops.set(id, simple(all));
    }
    const shade = (l: { at: number; c: number[] }[], t: number, c: number) => { const k = l.findIndex((s) => s.at >= t); if (k <= 0) return (k < 0 ? l.at(-1)! : l[0]).c[c]; const a = l[k - 1], b = l[k]; return a.c[c] + ((b.c[c] - a.c[c]) * (t - a.at)) / (b.at - a.at); };
    for (let i = 0; i < n; i++) { const q = pure[i] ? ways.get(label[i]) : undefined; if (!q) continue; const l = stops.get(label[i])!; if (!l.length) continue; const t = along(q, i); for (let c = 0; c < 3; c++) q.off += (px[i * 4 + c] - shade(l, t, c)) ** 2; q.n++; }
    for (const [id, q] of ways) {
      const l = stops.get(id)!; if (l.length < 2 || Math.sqrt(q.off / (q.n || 1)) > 16) continue;
      const first = l[0].at, last = l.at(-1)!.at, at = (t: number): Point => { const v = q.lo + t * (q.hi - q.lo), a = areas[id], middle = ((a.x0 + a.x1) / 2) * -q.u[1] + ((a.y0 + a.y1) / 2) * q.u[0]; return [v * q.u[0] - middle * q.u[1] + 0.5, v * q.u[1] + middle * q.u[0] + 0.5]; };
      fills.set(id, { kind: 'gradient', from: at(first), to: at(last), stops: l.map((s) => ({ at: +((s.at - first) / (last - first)).toFixed(3), color: hex(s.c) })) });
    }
    return fills;
  }
  /** The pixels of an area. Where others lie on top, its own colours continue. */
  async function pixels(a: Area): Promise<string> {
    const W = a.x1 - a.x0 + 1, H = a.y1 - a.y0 + 1, data = new Uint8Array(W * H * 4), done = new Uint8Array(W * H); let now: number[] = [];
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) { const i = (y + a.y0) * w + x + a.x0, q = y * W + x; if (label[i] === a.id && (pure[i] || px[i * 4 + 3] < 250)) { data.set(px.subarray(i * 4, i * 4 + 4), q * 4); done[q] = 1; now.push(q); } }
    while (now.length) { const later: number[] = []; for (const q of now) for (const d of [-1, 1, -W, W]) { const t = q + d; if (t < 0 || t >= W * H || done[t] || ((d === 1 || d === -1) && ((t / W) | 0) !== ((q / W) | 0))) continue; done[t] = 1; data.copyWithin(t * 4, q * 4, q * 4 + 4); later.push(t); } now = later; }
    return `data:image/png;base64,${(await sharp(data, { raw: { width: W, height: H, channels: 4 } }).png().toBuffer()).toString('base64')}`;
  }
}
/** Which fill in pixels of the small picture an element's fill was made from. */
const sources = new WeakMap<LogoFill, LogoFill>();
const BINS = 24;
/** Leaves out the stops that lie on the line between their neighbours. */
function simple(l: { at: number; c: number[] }[]): { at: number; c: number[] }[] {
  if (l.length < 3) return l;
  const a = l[0], b = l.at(-1)!; let worst = 0, k = 0;
  l.forEach((s, i) => { const t = (s.at - a.at) / (b.at - a.at), e = Math.hypot(...s.c.map((v, c) => v - a.c[c] - (b.c[c] - a.c[c]) * t)); if (e > worst) { worst = e; k = i; } });
  return worst < 7 ? [a, b] : [...simple(l.slice(0, k + 1)).slice(0, -1), ...simple(l.slice(k))];
}
