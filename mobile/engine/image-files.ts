/** Reading and writing the parts of image files that a browser hides: sizes, turns, resolution, TIFF. */
import { zlibSync } from 'fflate';
import * as UTIF from 'utif2';

export interface Meta {
  format: 'jpeg' | 'png' | 'gif' | 'webp' | 'tiff' | 'avif';
  width?: number; height?: number; channels?: number; space?: string; orientation?: number; density?: number; hasAlpha?: boolean;
}
const ascii = (b: Uint8Array, from: number, to: number) => String.fromCharCode(...b.subarray(from, to));
const view = (b: Uint8Array) => new DataView(b.buffer, b.byteOffset, b.byteLength);

export function formatOf(b: Uint8Array): Meta['format'] | undefined {
  const start = ascii(b, 0, 12);
  if (b[0] === 0xff && b[1] === 0xd8) return 'jpeg';
  if (start.startsWith('\x89PNG')) return 'png';
  if (start.startsWith('GIF8')) return 'gif';
  if (start.startsWith('RIFF') && start.endsWith('WEBP')) return 'webp';
  if (/^(II\*\0|MM\0\*)/.test(start)) return 'tiff';
  if (/ftypavi[fs]/.test(start)) return 'avif';
  return undefined;
}

/** Calls `use` for every part of a JPEG before its picture data. */
function segments(b: Uint8Array, use: (marker: number, from: number, to: number) => void): void {
  for (let p = 2; p + 4 < b.length && b[p] === 0xff; ) {
    const marker = b[p + 1];
    if (marker === 0xff) { p++; continue; }
    if (marker === 0xda) return;
    const end = p + 2 + ((b[p + 2] << 8) | b[p + 3]);
    use(marker, p, end);
    p = end;
  }
}
function exif(b: Uint8Array): Pick<Meta, 'orientation' | 'density'> {
  const v = view(b), little = ascii(b, 0, 2) === 'II', out: Pick<Meta, 'orientation' | 'density'> = {};
  const at = v.getUint32(4, little), n = v.getUint16(at, little);
  let unit = 2;
  for (let i = 0; i < n; i++) {
    const p = at + 2 + i * 12, tag = v.getUint16(p, little);
    if (tag === 0x0112) out.orientation = v.getUint16(p + 8, little);
    if (tag === 0x0128) unit = v.getUint16(p + 8, little);
    if (tag === 0x011a) { const o = v.getUint32(p + 8, little); out.density = v.getUint32(o, little) / (v.getUint32(o + 4, little) || 1); }
  }
  if (out.density && unit === 3) out.density *= 2.54;
  return out;
}

/** What the header says. Formats without a size here are measured by decoding them. */
export function readMeta(b: Uint8Array): Meta {
  const format = formatOf(b), v = view(b);
  if (!format) throw new Error('Input buffer contains unsupported image format');
  const meta: Meta = { format, orientation: 1, space: 'srgb' };
  if (format === 'jpeg') {
    meta.hasAlpha = false;
    segments(b, (marker, p) => {
      if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker)) {
        meta.height = v.getUint16(p + 5); meta.width = v.getUint16(p + 7); meta.channels = b[p + 9];
        meta.space = meta.channels === 1 ? 'b-w' : meta.channels === 4 ? 'cmyk' : 'srgb';
      } else if (marker === 0xe0 && ascii(b, p + 4, p + 8) === 'JFIF' && b[p + 11]) meta.density ??= v.getUint16(p + 12) * (b[p + 11] === 2 ? 2.54 : 1);
      else if (marker === 0xe1 && ascii(b, p + 4, p + 8) === 'Exif') try { const e = exif(b.subarray(p + 10)); meta.orientation = e.orientation ?? 1; meta.density = e.density ?? meta.density; } catch { /* A damaged note does not make the picture unusable. */ }
    });
    if (!meta.width || !meta.height) throw new Error('JPEG without a size');
  } else if (format === 'png') {
    meta.width = v.getUint32(16); meta.height = v.getUint32(20); meta.hasAlpha = (b[25] & 4) > 0;
    for (let p = 8; p + 12 <= b.length; p += 12 + v.getUint32(p)) {
      const type = ascii(b, p + 4, p + 8);
      if (type === 'IDAT') break;
      if (type === 'tRNS') meta.hasAlpha = true;
      if (type === 'pHYs' && b[p + 16] === 1) meta.density = Math.round(v.getUint32(p + 8) * 0.0254);
    }
    meta.channels = (b[25] & 2 ? 3 : 1) + (meta.hasAlpha ? 1 : 0);
  }
  return meta;
}

/** Removes notes from a JPEG that would change how it is shown: its turn, and its colour profile. */
export function plainJpeg(b: Uint8Array): Uint8Array {
  const parts = [b.subarray(0, 2)];
  let end = 2;
  segments(b, (marker, from, to) => { if (marker !== 0xe1 && marker !== 0xe2) parts.push(b.subarray(from, to)); end = to; });
  parts.push(b.subarray(end));
  return join(parts);
}
export function join(parts: Uint8Array[]): Uint8Array {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) { out.set(p, at); at += p.length; }
  return out;
}

const CRC = Uint32Array.from({ length: 256 }, (_, n) => { for (let k = 0; k < 8; k++) n = n & 1 ? 0xedb88320 ^ (n >>> 1) : n >>> 1; return n >>> 0; });
const crc = (b: Uint8Array) => { let c = 0xffffffff; for (const x of b) c = CRC[(c ^ x) & 255] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
/** Writes the resolution into a finished JPEG or PNG. */
export function withDensity(b: Uint8Array, dpi: number): Uint8Array {
  const format = formatOf(b);
  if (format === 'jpeg') {
    const jfif = new Uint8Array([0xff, 0xe0, 0, 16, 0x4a, 0x46, 0x49, 0x46, 0, 1, 1, 1, dpi >> 8, dpi & 255, dpi >> 8, dpi & 255, 0, 0]);
    const old = b[2] === 0xff && b[3] === 0xe0 ? 4 + ((b[4] << 8) | b[5]) : 2;
    return join([b.subarray(0, 2), jfif, b.subarray(old)]);
  }
  if (format === 'png') {
    const chunk = new Uint8Array(21), v = view(chunk), n = Math.round(dpi / 0.0254);
    v.setUint32(0, 9); chunk.set([0x70, 0x48, 0x59, 0x73], 4); v.setUint32(8, n); v.setUint32(12, n); chunk[16] = 1; v.setUint32(17, crc(chunk.subarray(4, 17)));
    return join([b.subarray(0, 33), chunk, b.subarray(33)]);
  }
  return b;
}

export interface Pixels { width: number; height: number; data: Uint8Array }
type Ifd = UTIF.IFD & Record<string, number[] | undefined>;
/** Fractions come as two numbers. */
const number = (v: unknown): number | undefined => (Array.isArray(v) ? v[0] / (v[1] || 1) : (v as number | undefined));
export function readTiff(b: Uint8Array): { pages: number; page(index: number): Pixels & Pick<Meta, 'orientation' | 'density' | 'hasAlpha'> & { samples: number } } {
  const buffer = b.slice().buffer;
  const ifds = (UTIF.decode(buffer) as Ifd[]).filter((i) => i['t256']?.[0] && i['t257']?.[0]);
  if (!ifds.length) throw new Error('TIFF without pictures');
  return {
    pages: ifds.length,
    page(index) {
      const ifd = ifds[index];
      if (!ifd) throw new Error('This page does not exist');
      UTIF.decodeImage(buffer, ifd);
      const density = number(ifd['t282']?.[0]), samples = ifd['t277']?.[0] ?? 1;
      return { width: ifd.width, height: ifd.height, data: UTIF.toRGBA8(ifd), orientation: ifd['t274']?.[0] ?? 1, samples, density: density && (ifd['t296']?.[0] === 3 ? density * 2.54 : density), hasAlpha: samples === 2 || (samples === 4 && ifd['t262']?.[0] === 2) };
    },
  };
}

/** One or more RGB pages in a TIFF file. */
export function writeTiff(pages: Pixels[], dpi = 72): Uint8Array {
  const parts: Uint8Array[] = [new Uint8Array([0x49, 0x49, 42, 0, 0, 0, 0, 0])];
  let size = 8, link = { part: parts[0], at: 4 };
  const add = (p: Uint8Array) => { if (p.length % 2) p = join([p, new Uint8Array(1)]); parts.push(p); size += p.length; return size - p.length; };
  for (const { width, height, data } of pages) {
    // Each colour is stored as the difference from its left neighbour, which compresses better.
    const rgb = new Uint8Array(width * height * 3);
    for (let y = 0, i = 0, o = 0; y < height; y++) for (let x = 0; x < width; x++, i += 4, o += 3) for (let c = 0; c < 3; c++) rgb[o + c] = data[i + c] - (x ? data[i + c - 4] : 0);
    const packed = zlibSync(rgb, { level: 6 }), strip = add(packed);
    const extra = new Uint8Array(14), e = view(extra);
    for (const p of [0, 2, 4]) e.setUint16(p, 8, true);
    e.setUint32(6, Math.round(dpi * 100), true); e.setUint32(10, 100, true);
    const more = add(extra);
    const tags: [tag: number, type: 3 | 4 | 5, count: number, value: number][] = [
      [256, 4, 1, width], [257, 4, 1, height], [258, 3, 3, more], [259, 3, 1, 8], [262, 3, 1, 2], [273, 4, 1, strip], [277, 3, 1, 3], [278, 4, 1, height],
      [279, 4, 1, packed.length], [282, 5, 1, more + 6], [283, 5, 1, more + 6], [284, 3, 1, 1], [296, 3, 1, 2], [317, 3, 1, 2]];
    const ifd = new Uint8Array(6 + tags.length * 12), v = view(ifd);
    v.setUint16(0, tags.length, true);
    tags.forEach(([tag, type, count, value], i) => { const p = 2 + i * 12; v.setUint16(p, tag, true); v.setUint16(p + 2, type, true); v.setUint32(p + 4, count, true); v.setUint32(p + 8, value, true); });
    view(link.part).setUint32(link.at, add(ifd), true);
    link = { part: ifd, at: ifd.length - 4 };
  }
  return join(parts);
}
