import { writeFile } from 'node:fs/promises';
import path from 'node:path';
import { PDFDocument, rgb } from '@cantoo/pdf-lib';
import sharp from 'sharp';
import { isPngData, type QrCodeOptions, type QrDesign } from '../../../shared/contracts';
import { QUIET, isColor, logoBox, qrMatrix, qrPath, qrProblem, qrText, type QrMatrix } from '../../../shared/qr';
import type { Operation } from '../core/operation';
import { DoclyError } from '../core/errors';
import { loadImage } from '../tools/images';

/** Side of the picture, before rounding to whole modules. Sharp on a poster, and still a small file. */
const PIXELS = 2000;
/** Side of the PDF page: 10 cm. */
const POINTS = 283.46;
const LOGO = 320;
const channels = (hex: string) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
const pngOf = (logo: string) => Buffer.from(logo.slice(logo.indexOf(',') + 1), 'base64');

/** A small copy of a picture, kept inside the list of codes so that the original may be moved or deleted. */
export async function makeLogo(file: string): Promise<string> {
  const image = await loadImage(file);
  const png = await image.frame(0).resize(LOGO, LOGO, { fit: 'inside', withoutEnlargement: true }).toColourspace('srgb').ensureAlpha().png().toBuffer();
  return `data:image/png;base64,${png.toString('base64')}`;
}

/** Whole pixels per module, so that every edge is sharp. Drawn by hand: the Android version has no SVG renderer. */
async function asPng(m: QrMatrix, design: QrDesign): Promise<Buffer> {
  const all = m.size + 2 * QUIET, k = Math.max(1, Math.round(PIXELS / all)), side = all * k, [dark, light] = [channels(design.dark), channels(design.light)];
  const data = Buffer.alloc(side * side * 3);
  for (let y = 0, i = 0; y < side; y++) {
    const row = m.rows[Math.floor(y / k) - QUIET];
    for (let x = 0; x < side; x++) for (const v of row?.[Math.floor(x / k) - QUIET] ? dark : light) data[i++] = v;
  }
  if (design.logo) {
    const box = logoBox(m), width = Math.round(box.width * k);
    const { data: logo, info } = await sharp(pngOf(design.logo)).resize(width, width, { fit: 'inside' }).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
    const left = Math.round(box.at * k + (width - info.width) / 2), top = Math.round(box.at * k + (width - info.height) / 2);
    for (let y = 0; y < info.height; y++) for (let x = 0; x < info.width; x++) {
      const from = (y * info.width + x) * 4, to = ((top + y) * side + left + x) * 3, a = logo[from + 3] / 255;
      for (let c = 0; c < 3; c++) data[to + c] = Math.round(logo[from + c] * a + data[to + c] * (1 - a));
    }
  }
  return sharp(data, { raw: { width: side, height: side, channels: 3 } }).png().toBuffer();
}

function asSvg(m: QrMatrix, design: QrDesign): string {
  const all = m.size + 2 * QUIET, box = logoBox(m);
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${all} ${all}" width="${all * 10}" height="${all * 10}"><rect width="${all}" height="${all}" fill="${design.light}"/><path fill="${design.dark}" shape-rendering="crispEdges" d="${qrPath(m)}"/>${
    design.logo ? `<image x="${box.at}" y="${box.at}" width="${box.width}" height="${box.width}" href="${design.logo}"/>` : ''}</svg>\n`;
}

async function asPdf(m: QrMatrix, design: QrDesign, title: string): Promise<Uint8Array> {
  const doc = await PDFDocument.create(), page = doc.addPage([POINTS, POINTS]), k = POINTS / (m.size + 2 * QUIET);
  const color = (hex: string) => { const [r, g, b] = channels(hex); return rgb(r / 255, g / 255, b / 255); };
  doc.setTitle(title);
  page.drawRectangle({ x: 0, y: 0, width: POINTS, height: POINTS, color: color(design.light) });
  page.drawSvgPath(qrPath(m), { x: 0, y: POINTS, scale: k, color: color(design.dark), borderWidth: 0 });
  if (design.logo) {
    const image = await doc.embedPng(pngOf(design.logo)), box = logoBox(m), s = (box.width * k) / Math.max(image.width, image.height), width = image.width * s, height = image.height * s, middle = (box.at + box.width / 2) * k;
    page.drawImage(image, { x: middle - width / 2, y: POINTS - middle - height / 2, width, height });
  }
  return doc.save();
}

export const qrCode: Operation<'qr-code'> = {
  id: 'qr-code', suffix: '', needsFiles: false,
  async run(ctx, _inputs, { content, design, format }: QrCodeOptions) {
    const problem = qrProblem(content);
    if (problem) throw new DoclyError('invalid-options', problem);
    if (!isColor(design.dark) || !isColor(design.light) || (design.logo && !isPngData(design.logo))) throw new DoclyError('invalid-options', 'The colours or the logo of this code are not valid.');
    const matrix = qrMatrix(qrText(content), !!design.logo);
    if (!matrix) throw new DoclyError('too-large', 'This is too much text for a QR code.', design.logo ? 'Use less text, or remove the logo.' : 'Use less text.');
    const file = path.join(ctx.workDir, `code.${format}`);
    await writeFile(file, format === 'png' ? await asPng(matrix, design) : format === 'svg' ? asSvg(matrix, design) : await asPdf(matrix, design, ctx.outputName));
    return { files: [{ file, name: `${ctx.outputName}.${format}` }] };
  },
};
