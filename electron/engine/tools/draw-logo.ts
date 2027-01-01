import { readFile, stat } from 'node:fs/promises';
import sharp, { type Sharp } from 'sharp';
import type { Logo } from '../../../shared/contracts';
import { toSvg } from '../../../shared/logo';
import { DoclyError } from '../core/errors';

// The Android version has its own copy of this file (mobile/engine/draw-logo.ts), because a browser draws in another way.
/** The logo as a PNG of this width, in pixels. */
export const drawLogo = (logo: Logo, width: number): Promise<Buffer> => sharp(Buffer.from(toSvg(logo, width)), { unlimited: true, limitInputPixels: false }).png().toBuffer();

const LONGEST = 1600;
/** Any other SVG as a picture, in which elements are then looked for like in a photo. It cannot load other files or addresses. */
export async function drawSvg(file: string): Promise<{ frame(i: number): Sharp; width: number; height: number }> {
  if ((await stat(file)).size > 20_000_000) throw new DoclyError('too-large', 'This drawing is too large to process.');
  const data = await readFile(file);
  try {
    const { width = 1, height = 1 } = await sharp(data, { density: 72 }).metadata(), density = Math.max(1, Math.min(7200, (72 * LONGEST) / Math.max(width, height)));
    const picture = await sharp(data, { density }).resize(LONGEST, LONGEST, { fit: 'inside' }).png().toBuffer({ resolveWithObject: true });
    return { frame: () => sharp(picture.data), width: picture.info.width, height: picture.info.height };
  } catch (cause) { throw new DoclyError('corrupted', 'This drawing is damaged and could not be read.', undefined, { cause }); }
}
