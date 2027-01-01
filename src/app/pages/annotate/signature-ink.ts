import type { SignatureArt } from '../../../../shared/contracts';

/** A point of the pen: position, and how thick the line is there. */
export type Dab = [x: number, y: number, width: number];
const THIN = 1.6, THICK = 4.6;

/** Follows the pen like a real one: fast strokes are thin, slow ones thick. A stylus decides with its pressure. */
export class Pen {
  readonly dabs: Dab[] = [];
  private last = 0;
  add(x: number, y: number, time: number, pressure?: number): void {
    const before = this.dabs.at(-1);
    if (!before) { this.dabs.push([x, y, pressure ? THIN + pressure * 4 : 3.2]); this.last = time; return; }
    const distance = Math.hypot(x - before[0], y - before[1]);
    if (distance < 2) return;
    const speed = distance / Math.max(1, time - this.last), goal = pressure ? THIN + pressure * 4 : THICK - Math.min(1, speed / 2.2) * (THICK - THIN);
    this.dabs.push([x, y, before[2] * 0.7 + goal * 0.3]);
    this.last = time;
  }
}

/** Rounds the corners that come from measuring the pen only now and then. */
function smooth(dabs: Dab[]): Dab[] {
  let out = dabs;
  for (let n = 0; n < 2; n++) out = out.map((d, i) => (i && i < out.length - 1 ? d.map((v, k) => (out[i - 1][k] + 2 * v + out[i + 1][k]) / 4) as Dab : d));
  // Points in between, on a curve through the measured ones.
  return out.flatMap((p1, i): Dab[] => {
    const p2 = out[i + 1];
    if (!p2) return [p1];
    const p0 = out[i - 1] ?? p1, p3 = out[i + 2] ?? p2, steps = Math.min(6, Math.max(1, Math.round(Math.hypot(p2[0] - p1[0], p2[1] - p1[1]) / 4)));
    return Array.from({ length: steps }, (_, s) => { const t = s / steps; return p1.map((v, k) => (2 * v + (p2[k] - p0[k]) * t + (2 * p0[k] - 5 * v + 4 * p2[k] - p3[k]) * t * t + (3 * v - p0[k] - 3 * p2[k] + p3[k]) * t ** 3) / 2) as Dab; });
  });
}

const at = (x: number, y: number) => `${x.toFixed(1)} ${y.toFixed(1)}`;
function dot(x: number, y: number, r: number): string {
  const k = r * 0.5523;
  return `M${at(x - r, y)}C${at(x - r, y - k)} ${at(x - k, y - r)} ${at(x, y - r)}C${at(x + k, y - r)} ${at(x + r, y - k)} ${at(x + r, y)}C${at(x + r, y + k)} ${at(x + k, y + r)} ${at(x, y + r)}C${at(x - k, y + r)} ${at(x - r, y + k)} ${at(x - r, y)}Z`;
}
/** Outline of a stroke: a dot at every point and a band to the next. All turn the same way, so overlaps stay filled. */
export function outline(dabs: Dab[], dx = 0, dy = 0): string {
  const line = smooth(dabs);
  return line.map(([x, y, w], i) => {
    const a = [x - dx, y - dy], next = line[i + 1], end = dot(a[0], a[1], w / 2);
    if (!next) return end;
    const b = [next[0] - dx, next[1] - dy], length = Math.hypot(b[0] - a[0], b[1] - a[1]);
    if (length < 0.05) return end;
    const nx = -(b[1] - a[1]) / length, ny = (b[0] - a[0]) / length, r = w / 2, q = next[2] / 2;
    return `${end}M${at(a[0] + nx * r, a[1] + ny * r)}L${at(a[0] - nx * r, a[1] - ny * r)}L${at(b[0] - nx * q, b[1] - ny * q)}L${at(b[0] + nx * q, b[1] + ny * q)}Z`;
  }).join('');
}
/** Cuts the drawing out of the pad. */
export function inkOf(strokes: Dab[][]): SignatureArt | undefined {
  const all = strokes.flat();
  if (!all.length) return undefined;
  const x0 = Math.min(...all.map((d) => d[0])) - 3, y0 = Math.min(...all.map((d) => d[1])) - 3, width = Math.max(...all.map((d) => d[0])) + 3 - x0, height = Math.max(...all.map((d) => d[1])) + 3 - y0;
  return width < 20 ? undefined : { kind: 'ink', path: strokes.map((s) => outline(s, x0, y0)).join(''), width, height };
}
