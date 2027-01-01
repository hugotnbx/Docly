import type { Point } from '../../../shared/contracts';

/** How far a curve may be from the edge that it follows, in pixels. */
const CLOSE = 0.5;
const minus = (a: Point, b: Point): Point => [a[0] - b[0], a[1] - b[1]], plus = (a: Point, b: Point, k = 1): Point => [a[0] + b[0] * k, a[1] + b[1] * k], dot = (a: Point, b: Point) => a[0] * b[0] + a[1] * b[1];
const size = (a: Point) => Math.hypot(a[0], a[1]), unit = (a: Point): Point => { const n = size(a) || 1; return [a[0] / n, a[1] / n]; };

/** Lines around the area where the values are over 0.5, found between the pixels. Everything outside the picture counts as 0. */
export function contours(value: Float32Array, width: number, height: number): Point[][] {
  const W = width + 2, at = (x: number, y: number) => (x < 1 || y < 1 || x > width || y > height ? 0 : value[(y - 1) * width + x - 1]);
  // Every crossing of a grid line is known by its number: two for each grid point, one to the right and one down.
  const next = new Map<number, number>();
  for (let y = 0; y <= height; y++) for (let x = 0; x <= width; x++) {
    const a = at(x, y) > 0.5, b = at(x + 1, y) > 0.5, c = at(x + 1, y + 1) > 0.5, d = at(x, y + 1) > 0.5;
    if (a === b && b === c && c === d) continue;
    const top = 2 * (y * W + x), left = top + 1, right = top + 3, bottom = 2 * ((y + 1) * W + x);
    // The filled side is on the right of the line. Filled corners that only touch stay apart.
    if (a && !d) next.set(left, b ? (c ? bottom : right) : top);
    if (b && !a) next.set(top, c ? (d ? left : bottom) : right);
    if (c && !b) next.set(right, d ? (a ? top : left) : bottom);
    if (d && !c) next.set(bottom, a ? (b ? right : top) : left);
  }
  const where = (e: number): Point => {
    const g = e >> 1, x = g % W, y = (g / W) | 0, a = at(x, y), b = e & 1 ? at(x, y + 1) : at(x + 1, y), t = (0.5 - a) / (b - a);
    return e & 1 ? [x - 0.5, y - 0.5 + t] : [x - 0.5 + t, y - 0.5];
  };
  const rings: Point[][] = [];
  for (const start of next.keys()) {
    const ring: Point[] = [];
    for (let e: number | undefined = start; e !== undefined && next.has(e); ) { const to: number = next.get(e)!; next.delete(e); ring.push(where(e)); e = to; }
    if (ring.length > 3) rings.push(ring);
  }
  return rings;
}

/** Places where an edge turns sharply, as numbers of points. */
function corners(ring: Point[]): number[] {
  const n = ring.length, reach = Math.min(5, Math.floor(n / 4)), sharp = new Float64Array(n);
  if (reach < 2) return [];
  const p = (i: number) => ring[(i + n) % n];
  for (let i = 0; i < n; i++) sharp[i] = Math.acos(Math.max(-1, Math.min(1, dot(unit(minus(p(i), p(i - reach))), unit(minus(p(i + reach), p(i)))))));
  const out: number[] = [];
  for (let i = 0; i < n; i++) {
    if (sharp[i] < 0.72) continue;
    let best = true;
    for (let k = -reach; k <= reach && best; k++) if (k && (sharp[(i + k + n) % n] > sharp[i] || (sharp[(i + k + n) % n] === sharp[i] && k < 0))) best = false;
    // A tight curve turns just as much further out. A corner has straight sides.
    const far = Math.min(reach * 2, Math.floor(n / 4)), wide = Math.acos(Math.max(-1, Math.min(1, dot(unit(minus(p(i - 2), p(i - far))), unit(minus(p(i + far), p(i + 2)))))));
    if (best && wide < sharp[i] * 1.75 + 0.1) out.push(i);
  }
  return out;
}

type Curve = [Point, Point, Point, Point];
const on = ([a, b, c, d]: Curve, t: number): Point => { const u = 1 - t, k = [u * u * u, 3 * u * u * t, 3 * u * t * t, t * t * t]; return [k[0] * a[0] + k[1] * b[0] + k[2] * c[0] + k[3] * d[0], k[0] * a[1] + k[1] * b[1] + k[2] * c[1] + k[3] * d[1]]; };
/** The curve with these directions at its ends that comes closest to the points (Schneider, Graphics Gems 1990). */
function bend(p: Point[], u: number[], t1: Point, t2: Point): Curve {
  const a = p[0], d = p.at(-1)!;
  let [c00, c01, c11, x0, x1] = [0, 0, 0, 0, 0];
  for (let i = 0; i < p.length; i++) {
    const t = u[i], v = 1 - t, b1 = 3 * t * v * v, b2 = 3 * t * t * v, a1: Point = [t1[0] * b1, t1[1] * b1], a2: Point = [t2[0] * b2, t2[1] * b2], rest = minus(p[i], on([a, a, d, d], t));
    c00 += dot(a1, a1); c01 += dot(a1, a2); c11 += dot(a2, a2); x0 += dot(a1, rest); x1 += dot(a2, rest);
  }
  const det = c00 * c11 - c01 * c01, long = size(minus(d, a));
  let l = det ? (x0 * c11 - x1 * c01) / det : 0, r = det ? (c00 * x1 - c01 * x0) / det : 0;
  if (l < long * 1e-3 || r < long * 1e-3 || l > long * 4 || r > long * 4) l = r = long / 3;
  return [a, plus(a, t1, l), plus(d, t2, r), d];
}
function closer(c: Curve, p: Point, t: number): number {
  const q = minus(on(c, t), p), d1 = [0, 1, 2].map((i) => minus(c[i + 1], c[i]).map((v) => v * 3) as Point), d2 = [0, 1].map((i) => minus(d1[i + 1], d1[i]).map((v) => v * 2) as Point), u = 1 - t;
  const f: Point = [0, 1].map((j) => u * u * d1[0][j] + 2 * u * t * d1[1][j] + t * t * d1[2][j]) as Point, s: Point = [0, 1].map((j) => u * d2[0][j] + t * d2[1][j]) as Point, k = dot(f, f) + dot(q, s);
  return Math.abs(k) < 1e-9 ? t : Math.max(0, Math.min(1, t - dot(q, f) / k));
}
function fit(p: Point[], t1: Point, t2: Point, out: Curve[], loose: number): void {
  if (p.length === 2) { const k = size(minus(p[1], p[0])) / 3; out.push([p[0], plus(p[0], t1, k), plus(p[1], t2, k), p[1]]); return; }
  let u = [0];
  for (let i = 1; i < p.length; i++) u.push(u[i - 1] + size(minus(p[i], p[i - 1])));
  u = u.map((v) => v / (u.at(-1)! || 1));
  let worst = 0, split = p.length >> 1;
  for (let round = 0; round < 5; round++) {
    const c = bend(p, u, t1, t2);
    worst = 0;
    for (let i = 1; i < p.length - 1; i++) { const e = size(minus(on(c, u[i]), p[i])); if (e > worst) { worst = e; split = i; } }
    if (worst < loose) { out.push(c); return; }
    if (worst > loose * 6) break;
    u = u.map((t, i) => closer(c, p[i], t));
  }
  const middle = unit(minus(p[Math.max(0, split - 2)], p[Math.min(p.length - 1, split + 2)]));
  fit(p.slice(0, split + 1), t1, middle, out, loose);
  fit(p.slice(split), [-middle[0], -middle[1]], t2, out, loose);
}
const straight = (p: Point[], loose: number) => { const a = p[0], d = unit(minus(p.at(-1)!, a)); return size(d) > 0.5 && p.every((q) => { const v = minus(q, a); return Math.abs(v[0] * d[1] - v[1] * d[0]) < loose; }); };
/** Ends of a side that is nearly level or upright are made so, because such edges are nearly always meant to be. */
function square(ring: Point[], at: number[]): Point[] {
  const p = at.map((i) => [...ring[i]] as Point), n = p.length;
  for (let i = 0; i < n; i++) {
    const a = p[i], b = p[(i + 1) % n], [dx, dy] = minus(b, a).map(Math.abs);
    if (n < 2 || Math.max(dx, dy) < 6) continue;
    const side = at[(i + 1) % n] > at[i] ? ring.slice(at[i], at[(i + 1) % n] + 1) : [...ring.slice(at[i]), ...ring.slice(0, at[(i + 1) % n] + 1)];
    for (const j of [0, 1] as const) if (Math.abs(a[j] - b[j]) < 1.2 && side.length > 4) {
      // The corners themselves are cut off by the pixels. The middle of the side is not.
      const inner = side.slice(Math.floor(side.length * 0.25), Math.ceil(side.length * 0.75)).map((q) => q[j]).sort((x, y) => x - y), value = inner[inner.length >> 1];
      if (side.every((q, k) => k < 3 || k > side.length - 4 || Math.abs(q[j] - value) < CLOSE)) a[j] = b[j] = value;
    }
  }
  return p;
}
/** A thin bar, such as the line under a name. Its ends are too short to be found as sides. */
function bar(ring: Point[], larger: number): Point[] | undefined {
  const [x0, x1, y0, y1] = ([0, 1] as const).flatMap((j) => [Math.min(...ring.map((p) => p[j])), Math.max(...ring.map((p) => p[j]))]), w = x1 - x0, h = y1 - y0, j = w > h ? 1 : 0;
  if (Math.min(w, h) > 7 * Math.max(1, larger) || Math.max(w, h) < 3 * Math.min(w, h)) return undefined;
  if (Math.abs(ring.reduce((n, [x, y], i) => { const [u, v] = ring[(i + 1) % ring.length]; return n + x * v - u * y; }, 0)) / 2 < w * h * 0.9) return undefined;
  const middle = j ? (y0 + y1) / 2 : (x0 + x1) / 2, side = (low: boolean) => { const l = ring.map((p) => p[j]).filter((v) => v < middle === low).sort((a, b) => a - b); return l[l.length >> 1]; }, a = side(true), b = side(false);
  return j ? [[x0, a], [x1, a], [x1, b], [x0, b]] : [[a, y0], [b, y0], [b, y1], [a, y1]];
}
/** Draws one outline with as few curves as possible. `put` turns a place in the picture into one in the drawing. `larger`: how much the picture was enlarged, which also enlarged the steps of its pixels. */
export function smooth(ring: Point[], put: (p: Point) => string, larger = 1): string {
  const line = bar(ring, larger);
  if (line) return `M${line.map(put).join('L')}Z`;
  const turns = corners(ring), n = ring.length, loose = CLOSE * Math.max(1, Math.min(2, larger / 2)), parts: string[] = [];
  // Evens out single pixels that stand out, as JPG files have them. Corners stay.
  for (let round = 0; round < Math.max(2, Math.min(16, larger * larger)); round++) { const was = ring; ring = was.map((p, i) => (turns.some((t) => Math.abs(t - i) < 3 || n - Math.abs(t - i) < 3) ? p : [0, 1].map((j) => p[j] / 2 + (was[(i + n - 1) % n][j] + was[(i + 1) % n][j]) / 4) as Point)); }
  const draw = (p: Point[], t1: Point, t2: Point) => { const c: Curve[] = []; fit(p, t1, t2, c, loose); for (const [, q, r, s] of c) parts.push(`C${put(q)} ${put(r)} ${put(s)}`); };
  if (!turns.length) {
    const p = [...ring, ring[0]], t = unit(minus(ring[Math.min(2, n - 1)], ring[(n - 2) % n]));
    draw(p, t, [-t[0], -t[1]]);
    return `M${put(ring[0])}${parts.join('')}Z`;
  }
  const ends = square(ring, turns);
  turns.forEach((from, k) => {
    const next = (k + 1) % turns.length, to = turns[next], p = to > from ? ring.slice(from, to + 1) : [...ring.slice(from), ...ring.slice(0, to + 1)];
    p[0] = ends[k]; p[p.length - 1] = ends[next];
    if (p.length < 4 || straight(p, loose)) { parts.push(`L${put(ends[next])}`); return; }
    const reach = Math.min(3, p.length - 1);
    draw(p, unit(minus(p[reach], p[0])), unit(minus(p[p.length - 1 - reach], p[p.length - 1])));
  });
  return `M${put(ends[0])}${parts.join('')}Z`;
}
