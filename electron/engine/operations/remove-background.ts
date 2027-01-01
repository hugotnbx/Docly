import path from 'node:path';
import sharp from 'sharp';
import type { BrushStroke, RemoveBackgroundOptions } from '../../../shared/contracts';
import { isColor } from '../../../shared/qr';
import { breathe, checkCancelled, type Operation } from '../core/operation';
import { DoclyError, cancelled } from '../core/errors';
import { loadImage } from '../tools/images';
import { SIDE, findSubject, scaledAlpha, type Subject } from '../tools/subject';

interface Cut { data: Buffer; width: number; height: number }

/** How much of every pixel a few strokes of the brush cover. */
async function painted(strokes: BrushStroke[], width: number, height: number): Promise<Buffer> {
  const line = (s: BrushStroke) => `<path stroke-width="${(s.size * width).toFixed(2)}" d="M${s.points.map(([x, y]) => `${(x * width).toFixed(1)} ${(y * height).toFixed(1)}`).join('L')}h.01"/>`;
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}"><g fill="none" stroke="#fff" stroke-linecap="round" stroke-linejoin="round">${strokes.map(line).join('')}</g></svg>`;
  return sharp(Buffer.from(svg), { limitInputPixels: false, unlimited: true }).resize(width, height, { fit: 'fill' }).ensureAlpha().extractChannel(3).raw().toBuffer();
}

/** The photo with its background made transparent. `limit`: longest side, for a smaller picture. */
async function cut(file: string, subject: Subject, strokes: BrushStroke[] = [], limit = Infinity, signal?: AbortSignal): Promise<Cut> {
  const scale = Math.min(1, limit / Math.max(subject.width, subject.height)), width = Math.max(1, Math.round(subject.width * scale)), height = Math.max(1, Math.round(subject.height * scale));
  const data = await (await loadImage(file)).frame(0).resize(width, height, { fit: 'fill' }).toColourspace('srgb').ensureAlpha().raw().toBuffer();
  if (data.length !== width * height * 4) throw new DoclyError('conversion', 'The colours of this photo could not be read.');
  const alpha = await scaledAlpha(subject, width, height);
  // Where the brush brings something back, the photo keeps its own colours. Elsewhere the edges lose the tint of the old background.
  const own = strokes.some((s) => !s.erase) ? new Uint8Array(width * height) : undefined;
  for (let n = 0; n < strokes.length;) {
    let end = n + 1;
    while (end < strokes.length && strokes[end].erase === strokes[n].erase) end++;
    const brush = await painted(strokes.slice(n, end), width, height), erase = strokes[n].erase;
    for (let i = 0; i < brush.length; i++) {
      const b = brush[i];
      if (!b) continue;
      const left = (alpha[i] * (255 - b)) / 255;
      if (!erase) own![i] = (255 * b + own![i] * left) / (b + left);
      alpha[i] = erase ? left : b + left;
    }
    n = end;
    await breathe();
    if (signal) checkCancelled(signal);
  }
  const { front, back } = subject, kx = SIDE / width, ky = SIDE / height;
  for (let y = 0, i = 0; y < height; y++) {
    if (y % 512 === 511) { await breathe(); if (signal) checkCancelled(signal); }
    const row = Math.min(SIDE - 1, Math.floor((y + 0.5) * ky)) * SIDE;
    for (let x = 0; x < width; x++, i++) {
      const a = alpha[i], to = i * 4;
      if (a > 0 && a < 255) {
        const at = (row + Math.min(SIDE - 1, Math.floor((x + 0.5) * kx))) * 3, share = a / 255, keep = own ? own[i] / 255 : 0;
        for (let c = 0; c < 3; c++) {
          // The mask is never exact, so the fainter a point, the more it follows the colour of the subject beside it.
          const f = front[at + c], v = f + share * share * (data[to + c] - share * f - (1 - share) * back[at + c]);
          data[to + c] = Math.min(255, Math.max(0, keep * data[to + c] + (1 - keep) * v + 0.5));
        }
      }
      data[to + 3] = (data[to + 3] * a) / 255;
    }
  }
  return { data, width, height };
}

/** For the screen. */
export async function cutOutPreview(file: string): Promise<Buffer> {
  const { data, width, height } = await cut(file, await findSubject(file), [], 1600);
  return sharp(data, { raw: { width, height, channels: 4 } }).webp({ quality: 90, effort: 1 }).toBuffer();
}

/** The part of the picture that is not empty. */
function filled({ data, width, height }: Cut): { left: number; top: number; width: number; height: number } | undefined {
  let [x0, y0, x1, y1] = [width, height, -1, -1];
  for (let y = 0, i = 3; y < height; y++) for (let x = 0; x < width; x++, i += 4) if (data[i] > 12) { if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; y1 = y; }
  return x1 < 0 ? undefined : { left: x0, top: y0, width: x1 - x0 + 1, height: y1 - y0 + 1 };
}

export const removeBackground: Operation<'remove-background'> = {
  id: 'remove-background', suffix: ' - no background',
  async run(ctx, [input], o: RemoveBackgroundOptions) {
    if (!['png', 'webp', 'jpg'].includes(o.format)) throw new DoclyError('invalid-options', 'This format is not available.');
    if (o.background === 'none' && o.format === 'jpg') throw new DoclyError('invalid-options', 'JPG pictures cannot be transparent.', 'Choose PNG or WebP, or a background.');
    if (o.background === 'color' && !isColor(o.color)) throw new DoclyError('invalid-options', 'Choose a colour for the background.');
    if (o.background === 'image' && !o.imagePath) throw new DoclyError('invalid-options', 'Choose a picture for the background.');
    ctx.progress(0.1, 'Finding the subject');
    const subject = await findSubject(input.path);
    checkCancelled(ctx.signal);
    ctx.progress(0.5, 'Removing the background');
    const done = await cut(input.path, subject, o.strokes, Infinity, ctx.signal), box = filled(done);
    if (!box) throw new DoclyError('invalid-options', 'Nothing is left of this photo.', 'Bring a part of it back with the brush.');
    const { width, height } = o.crop ? box : done;
    if (o.format === 'webp' && Math.max(width, height) > 16383) throw new DoclyError('too-large', 'This photo is too large for a WebP picture.', 'Choose PNG instead.');
    ctx.progress(0.75, 'Saving');
    let image = sharp(done.data, { raw: { width: done.width, height: done.height, channels: 4 } });
    if (o.crop) image = image.extract(box);
    if (o.background === 'color') image = image.flatten({ background: o.color });
    if (o.background === 'image') {
      const top = await image.raw().toBuffer();
      const under = await (await loadImage(o.imagePath)).frame(0).resize(width, height, { fit: 'cover' }).flatten({ background: '#ffffff' }).toColourspace('srgb').removeAlpha().raw().toBuffer();
      image = sharp(under, { raw: { width, height, channels: 3 } }).composite([{ input: top, raw: { width, height, channels: 4 } }]).removeAlpha();
    }
    if (ctx.signal.aborted) throw cancelled();
    const file = path.join(ctx.workDir, `photo.${o.format}`);
    await (o.format === 'png' ? image.png() : o.format === 'webp' ? image.webp({ quality: 92, alphaQuality: 100 }) : image.jpeg({ quality: 92, chromaSubsampling: '4:4:4' })).toFile(file);
    return { files: [{ file, name: `${ctx.outputName}.${o.format}` }] };
  },
};
