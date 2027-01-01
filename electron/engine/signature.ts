import { readFile } from 'node:fs/promises';
import * as fontkit from 'fontkit';
import sharp from 'sharp';
import type { SignatureArt, SignatureSource } from '../../shared/contracts';
import { SIGNATURE_FONTS } from '../../shared/annotation-shapes';
import { fontPath } from './core/config';
import { DoclyError } from './core/errors';
import { loadImage } from './tools/images';

type Glyph = { path: { commands: { command: string; args: number[] }[] } };
type Font = { characterSet: number[]; layout(text: string): { glyphs: Glyph[]; positions: { xAdvance: number; xOffset: number; yOffset: number }[] } };
const LETTERS: Record<string, string> = { moveTo: 'M', lineTo: 'L', quadraticCurveTo: 'Q', bezierCurveTo: 'C', closePath: 'Z' };

/** Turns a name into the outline of its letters, so it looks the same everywhere and can be resized like a drawing. */
async function typed(text: string, name: string): Promise<SignatureArt> {
  const file = SIGNATURE_FONTS[name]?.file, value = text.trim().slice(0, 80);
  if (!file || !value) throw new DoclyError('invalid-options', 'Type your name first.');
  const font = fontkit.create(await readFile(fontPath(file, true))) as unknown as Font;
  const known = new Set(font.characterSet), missing = [...new Set(value)].filter((c) => !known.has(c.codePointAt(0)!) && !/\s/.test(c));
  if (missing.length) throw new DoclyError('unsupported', `This style cannot write: ${missing.slice(0, 10).join(' ')}`, 'Choose another style, or draw your signature.');
  const { glyphs, positions } = font.layout(value), points: number[][] = [], out: [string, number[]][] = [];
  let pen = 0;
  for (const [i, g] of glyphs.entries()) {
    const p = positions[i];
    for (const { command, args } of g.path.commands) {
      const moved = args.map((n, k) => (k % 2 ? -(n + p.yOffset) : n + pen + p.xOffset));
      for (let k = 0; k < moved.length; k += 2) points.push(moved.slice(k, k + 2));
      out.push([LETTERS[command], moved]);
    }
    pen += p.xAdvance;
  }
  const [xs, ys] = [points.map((p) => p[0]), points.map((p) => p[1])];
  const min = (l: number[]) => l.reduce((a, b) => Math.min(a, b), Infinity), max = (l: number[]) => l.reduce((a, b) => Math.max(a, b), -Infinity);
  const [x, y] = [min(xs), min(ys)], scale = 200 / (max(ys) - y);
  if (!points.length || !Number.isFinite(scale)) throw new DoclyError('invalid-options', 'Type your name first.');
  const path = out.map(([c, a]) => c + a.map((n, k) => ((n - (k % 2 ? y : x)) * scale).toFixed(1)).join(' ')).join('');
  return { kind: 'ink', path, width: (max(xs) - x) * scale, height: 200 };
}

const BLOCK = 24;
/** Brightness of the paper around every pixel: the bright end of each block, blended between blocks. Evens out shadows in photos. */
function paper(grey: Uint8Array, w: number, h: number): (x: number, y: number) => number {
  const cols = Math.ceil(w / BLOCK), rows = Math.ceil(h / BLOCK), light = new Float32Array(cols * rows);
  for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) {
    const values: number[] = [];
    for (let y = r * BLOCK; y < Math.min(h, (r + 1) * BLOCK); y += 2) for (let x = c * BLOCK; x < Math.min(w, (c + 1) * BLOCK); x += 2) values.push(grey[y * w + x]);
    light[r * cols + c] = values.sort((a, b) => a - b)[Math.floor(values.length * 0.85)];
  }
  const at = (c: number, r: number) => light[Math.min(rows - 1, Math.max(0, r)) * cols + Math.min(cols - 1, Math.max(0, c))];
  return (x, y) => {
    const fx = x / BLOCK - 0.5, fy = y / BLOCK - 0.5, c = Math.floor(fx), r = Math.floor(fy), u = fx - c, v = fy - r;
    return (at(c, r) * (1 - u) + at(c + 1, r) * u) * (1 - v) + (at(c, r + 1) * (1 - u) + at(c + 1, r + 1) * u) * v;
  };
}

/** Keeps the ink of a signature on paper, and makes the paper transparent. */
async function scanned(file: string): Promise<SignatureArt> {
  const image = await loadImage(file);
  const { data, info } = await image.frame(0).resize(1400, 1400, { fit: 'inside', withoutEnlargement: true }).toColourspace('srgb').ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  const { width: w, height: h } = info, ready = image.hasAlpha && data.some((v, i) => i % 4 === 3 && v < 40);
  if (!ready) {
    const grey = new Uint8Array(w * h);
    for (let i = 0; i < grey.length; i++) grey[i] = 0.3 * data[i * 4] + 0.59 * data[i * 4 + 1] + 0.11 * data[i * 4 + 2];
    const light = paper(grey, w, h);
    for (let y = 0, i = 0; y < h; y++) for (let x = 0; x < w; x++, i++) data[i * 4 + 3] = 255 * Math.min(1, Math.max(0, (1 - grey[i] / Math.max(1, light(x, y)) - 0.14) / 0.22));
  }
  // The edges come from rows and columns with a few inked pixels, so single specks do not count.
  const cols = new Uint32Array(w), rows = new Uint32Array(h);
  let ink = 0;
  for (let y = 0, i = 3; y < h; y++) for (let x = 0; x < w; x++, i += 4) if (data[i] > 90) { cols[x]++; rows[y]++; ink++; }
  const range = (l: Uint32Array) => [l.findIndex((n) => n > 1), l.findLastIndex((n) => n > 1)], [x0, x1] = range(cols), [y0, y1] = range(rows);
  if (x0 < 0 || y0 < 0 || x1 - x0 < 12 || ink > w * h * 0.6) throw new DoclyError('unsupported', 'No signature was found in this picture.', 'Use a clear photo of dark ink on light, plain paper.');
  const left = Math.max(0, x0 - 2), top = Math.max(0, y0 - 2), width = Math.min(w, x1 + 3) - left, height = Math.min(h, y1 + 3) - top;
  const png = await sharp(data, { raw: { width: w, height: h, channels: 4 } }).extract({ left, top, width, height }).png().toBuffer();
  return { kind: 'picture', image: `data:image/png;base64,${png.toString('base64')}`, width, height };
}

export const makeSignature = (source: SignatureSource): Promise<SignatureArt> => ('text' in source ? typed(source.text, source.font) : scanned(source.path));
