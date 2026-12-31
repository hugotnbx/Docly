import { open, readFile, stat } from 'node:fs/promises';
import sharp, { type Sharp } from 'sharp';
import { decode as decodeBmp } from 'bmp-ts';
import { DoclyError } from '../core/errors';

sharp.cache(false); // Keeping files open would block replacing or deleting them on Windows.
sharp.concurrency(2);

export type ImageType = 'jpeg' | 'png' | 'webp' | 'gif' | 'tiff' | 'bmp' | 'heic' | 'avif';
const MAX_PIXELS = 500_000_000;

/** Detects the real format from the file's content: extensions are often wrong. */
export async function sniffImage(file: string): Promise<ImageType> {
  const { size } = await stat(file);
  if (size === 0) throw new DoclyError('empty', 'This file is empty.');
  const fh = await open(file, 'r');
  const head = Buffer.alloc(64);
  try { await fh.read(head, 0, 64, 0); } finally { await fh.close(); }
  const ascii = head.toString('latin1');
  if (head[0] === 0xff && head[1] === 0xd8) return 'jpeg';
  if (ascii.startsWith('\x89PNG')) return 'png';
  if (ascii.startsWith('RIFF') && ascii.slice(8, 12) === 'WEBP') return 'webp';
  if (ascii.startsWith('GIF8')) return 'gif';
  if (ascii.startsWith('II*\0') || ascii.startsWith('MM\0*') || ascii.startsWith('II+\0') || ascii.startsWith('MM\0+')) return 'tiff';
  if (ascii.startsWith('BM')) return 'bmp';
  if (ascii.slice(4, 8) === 'ftyp') return /avif|avis/.test(ascii.slice(8)) ? 'avif' : 'heic';
  throw new DoclyError('unsupported', 'This file is not a supported image.', 'Supported: JPG, PNG, HEIC, WEBP, BMP, TIFF and GIF.');
}

interface HeifImage { get_width(): number; get_height(): number; display(target: { data: Uint8ClampedArray; width: number; height: number }, cb: (r: unknown) => void): void; free?(): void }
interface Heif { HeifDecoder: new () => { decode(data: Uint8Array): HeifImage[] } }
let heif: Heif | undefined;

async function decodeHeic(file: string): Promise<Sharp> {
  // LGPL component: deliberately kept as a separate, replaceable module instead of bundled code.
  heif ??= require('libheif-js/wasm-bundle') as Heif;
  const images = new heif.HeifDecoder().decode(await readFile(file));
  if (!images?.length) throw new Error('no image in HEIF container');
  const image = images[0];
  const width = image.get_width();
  const height = image.get_height();
  const data = new Uint8ClampedArray(width * height * 4);
  await new Promise<void>((resolve, reject) => image.display({ data, width, height }, (r) => (r ? resolve() : reject(new Error('HEIF decoding failed')))));
  for (const i of images) i.free?.();
  // libheif already applies the stored rotation.
  return sharp(Buffer.from(data.buffer), { raw: { width, height, channels: 4 } });
}

async function decodeBitmap(file: string): Promise<Sharp> {
  const bmp = decodeBmp(await readFile(file), { toRGBA: true });
  const data = Buffer.from(bmp.data);
  // Most BMP files leave the unused alpha byte at 0, which would make the picture invisible.
  let alpha = false;
  for (let i = 3; i < data.length; i += 4) if (data[i] !== 0) { alpha = true; break; }
  if (!alpha) for (let i = 3; i < data.length; i += 4) data[i] = 255;
  return sharp(data, { raw: { width: bmp.width, height: Math.abs(bmp.height), channels: 4 } });
}

export interface LoadedImage { type: ImageType; frames: number; frame(index: number): Sharp; width: number; height: number; density?: number; hasAlpha: boolean; upright: boolean; cmyk: boolean }

export async function loadImage(file: string): Promise<LoadedImage> {
  const type = await sniffImage(file);
  try {
    if (type === 'heic' || type === 'bmp') {
      const img = type === 'heic' ? await decodeHeic(file) : await decodeBitmap(file);
      const meta = await img.metadata();
      const hasAlpha = !(await img.clone().stats()).isOpaque;
      return { type, frames: 1, frame: () => img.clone(), width: meta.width!, height: meta.height!, hasAlpha, upright: true, cmyk: false };
    }
    const meta = await sharp(file, { limitInputPixels: MAX_PIXELS }).metadata();
    const turned = (meta.orientation ?? 1) >= 5;
    const height = meta.pageHeight ?? meta.height!;
    return {
      type,
      frames: meta.pages ?? 1,
      frame: (index) => sharp(file, { page: index, limitInputPixels: MAX_PIXELS, failOn: 'error' }).rotate(),
      width: turned ? height : meta.width!,
      height: turned ? meta.width! : height,
      density: meta.density,
      hasAlpha: meta.hasAlpha ?? false,
      upright: (meta.orientation ?? 1) === 1,
      cmyk: meta.space === 'cmyk',
    };
  } catch (cause) {
    if (cause instanceof DoclyError) throw cause;
    if (/pixel limit/i.test(String(cause))) throw new DoclyError('too-large', 'This image is too large to process.', undefined, { cause });
    throw new DoclyError('corrupted', 'This image is damaged and could not be read.', undefined, { cause });
  }
}

/** Small preview for the UI. */
export async function imageThumbnail(file: string, size: number): Promise<Buffer> {
  const img = await loadImage(file);
  return img.frame(0).resize(size, size, { fit: 'inside', withoutEnlargement: true }).webp({ quality: 80 }).toBuffer();
}
