import path from 'node:path';
import { readFile, stat, writeFile } from 'node:fs/promises';
import { inflateSync } from 'node:zlib';
import sharp, { type Sharp } from 'sharp';
import { PDFArray, PDFDict, PDFDocument, PDFName, PDFNumber, PDFRawStream } from '@cantoo/pdf-lib';
import type { CompressionLevel } from '../../../shared/contracts';
import { breathe, checkCancelled, type OpContext, type Operation } from '../core/operation';
import { noteProtection, preparePdf, withPdf } from '../core/pdf-input';
import { qpdf } from '../tools/qpdf';

export const LEVELS: Record<CompressionLevel, { dpi: number; quality: number }> = {
  light: { dpi: 220, quality: 85 }, balanced: { dpi: 150, quality: 74 }, strong: { dpi: 96, quality: 55 },
};
const N = (name: string) => PDFName.of(name);

/** Undoes PNG and TIFF row predictors for 8-bit data. */
export function unpredict(data: Buffer, predictor: number, colors: number, columns: number): Buffer {
  if (predictor <= 1) return data;
  const row = colors * columns;
  if (predictor === 2) {
    const out = Buffer.from(data);
    for (let r = 0; r + row <= out.length; r += row) for (let i = colors; i < row; i++) out[r + i] = (out[r + i] + out[r + i - colors]) & 255;
    return out;
  }
  const rows = Math.floor(data.length / (row + 1));
  const out = Buffer.alloc(rows * row);
  for (let r = 0; r < rows; r++) {
    const type = data[r * (row + 1)];
    const src = r * (row + 1) + 1;
    const dst = r * row;
    for (let i = 0; i < row; i++) {
      const a = i >= colors ? out[dst + i - colors] : 0;
      const b = r ? out[dst + i - row] : 0;
      const c = r && i >= colors ? out[dst + i - row - colors] : 0;
      let p = 0;
      if (type === 1) p = a; else if (type === 2) p = b; else if (type === 3) p = (a + b) >> 1;
      else if (type === 4) { const e = a + b - c, pa = Math.abs(e - a), pb = Math.abs(e - b), pc = Math.abs(e - c); p = pa <= pb && pa <= pc ? a : pb <= pc ? b : c; }
      out[dst + i] = (data[src + i] + p) & 255;
    }
  }
  return out;
}

function components(cs: unknown, doc: PDFDocument): number {
  if (cs === N('DeviceRGB')) return 3;
  if (cs === N('DeviceGray')) return 1;
  if (cs instanceof PDFArray) {
    const kind = cs.lookup(0);
    if (kind === N('CalRGB')) return 3;
    if (kind === N('CalGray')) return 1;
    if (kind === N('ICCBased')) {
      const profile = doc.context.lookup(cs.get(1));
      const n = profile instanceof PDFRawStream ? profile.dict.lookupMaybe(N('N'), PDFNumber)?.asNumber() : 0;
      return n === 1 || n === 3 ? n : 0;
    }
  }
  return 0;
}

/** Re-encodes oversized images. Anything unusual (masks, CMYK, indexed colour, 1-bit scans) is left untouched. */
async function shrinkImages(ctx: OpContext, source: string, target: string, level: CompressionLevel): Promise<number> {
  const { dpi, quality } = LEVELS[level];
  // Largest size, in points, at which images of each pixel size are shown anywhere in the document.
  const shown = new Map<string, { w: number; h: number }>();
  await withPdf(source, async (pdf) => {
    for (let i = 0; i < pdf.pageCount; i++) {
      checkCancelled(ctx.signal);
      for (const im of pdf.images(i)) {
        const key = `${im.pixelWidth}x${im.pixelHeight}`;
        const old = shown.get(key) ?? { w: 0, h: 0 };
        shown.set(key, { w: Math.max(old.w, im.w, im.h), h: Math.max(old.h, im.w, im.h) });
      }
      if (i % 10 === 0) { ctx.progress(0.05 + (0.15 * i) / pdf.pageCount, 'Analysing images'); await breathe(); }
    }
  });
  const doc = await PDFDocument.load(await readFile(source), { updateMetadata: false });
  const images = doc.context.enumerateIndirectObjects().filter((e): e is [typeof e[0], PDFRawStream] => e[1] instanceof PDFRawStream && e[1].dict.lookup(N('Subtype')) === N('Image'));
  let changed = 0;
  for (const [i, [ref, stream]] of images.entries()) {
    checkCancelled(ctx.signal);
    ctx.progress(0.2 + (0.6 * i) / images.length, `Image ${i + 1} of ${images.length}`);
    await breathe();
    const d = stream.dict;
    const num = (k: string) => d.lookupMaybe(N(k), PDFNumber)?.asNumber() ?? 0;
    const width = num('Width'), height = num('Height');
    const bytes = Buffer.from(stream.getContents());
    if (bytes.length < 8_000 || width < 32 || height < 32) continue;
    if (d.has(N('ImageMask')) || d.has(N('Decode')) || d.lookup(N('Mask')) instanceof PDFArray) continue;
    const smask = d.lookup(N('SMask'));
    if (smask instanceof PDFRawStream && smask.dict.has(N('Matte'))) continue;
    if (num('BitsPerComponent') !== 8) continue;
    const n = components(d.lookup(N('ColorSpace')), doc);
    if (!n) continue;
    let filter = d.lookup(N('Filter'));
    if (filter instanceof PDFArray) { if (filter.size() !== 1) continue; filter = filter.lookup(0); }
    let parms = d.lookup(N('DecodeParms'));
    if (parms instanceof PDFArray) parms = parms.lookup(0);
    try {
      let img: Sharp;
      if (filter === N('DCTDecode')) {
        if (parms instanceof PDFDict) continue;
        // The PDF's colour space applies, not a profile inside the JPEG.
        img = sharp(bytes, { ignoreIcc: true, limitInputPixels: 500_000_000 });
        const meta = await img.metadata();
        if (meta.channels !== n || meta.width !== width || meta.height !== height) continue;
      } else if (filter === N('FlateDecode')) {
        const p = (k: string, def: number) => (parms instanceof PDFDict ? (parms.lookupMaybe(N(k), PDFNumber)?.asNumber() ?? def) : def);
        const raw = unpredict(inflateSync(bytes), p('Predictor', 1), p('Colors', 1), p('Columns', 1));
        if (raw.length < width * height * n) continue;
        // Flat artwork (logos, screenshots) gets blurry as JPEG: keep it lossless unless compressing hard.
        if (level === 'light') continue;
        img = sharp(raw.subarray(0, width * height * n), { raw: { width, height, channels: n as 1 | 3 } });
      } else continue;
      const place = shown.get(`${width}x${height}`);
      const long = Math.max(width, height);
      const limit = place && place.w > 0 ? Math.ceil((place.w / 72) * dpi) : long;
      if (limit < long * 0.9) img = img.resize({ width: Math.max(16, Math.round((width * limit) / long)), height: Math.max(16, Math.round((height * limit) / long)), fit: 'fill' });
      const { data, info } = await img.toColourspace(n === 1 ? 'b-w' : 'srgb').jpeg({ quality, mozjpeg: true }).toBuffer({ resolveWithObject: true });
      if (info.channels !== n || data.length > bytes.length * 0.9) continue;
      const dict = d.clone(doc.context);
      dict.set(N('Width'), PDFNumber.of(info.width));
      dict.set(N('Height'), PDFNumber.of(info.height));
      dict.set(N('Filter'), N('DCTDecode'));
      dict.set(N('Length'), PDFNumber.of(data.length));
      dict.delete(N('DecodeParms'));
      doc.context.assign(ref, PDFRawStream.of(dict, new Uint8Array(data)));
      changed++;
    } catch (e) {
      checkCancelled(ctx.signal);
      console.warn('compress: image left unchanged', String(e));
    }
  }
  if (changed) await writeFile(target, await doc.save({ updateFieldAppearances: false, addDefaultPage: false }));
  return changed;
}

export const compress: Operation<'compress'> = {
  id: 'compress',
  suffix: ' - compressed',
  async run(ctx, [input], o) {
    const pdf = await preparePdf(ctx, input, 'modify');
    let source = pdf.file;
    try {
      const smaller = path.join(ctx.workDir, 'images.pdf');
      if (await shrinkImages(ctx, pdf.file, smaller, o.level)) source = smaller;
    } catch (e) {
      checkCancelled(ctx.signal);
      console.warn('compress: images could not be processed', e);
      ctx.note('The images in this PDF could not be optimised; only its structure was.');
    }
    ctx.progress(0.85, 'Optimising the file structure');
    const file = path.join(ctx.workDir, 'compressed.pdf');
    await qpdf(['--object-streams=generate', '--compress-streams=y', '--recompress-flate', '--compression-level=9', source, file], ctx.signal);
    if ((await stat(file)).size >= (await stat(input.path)).size * 0.99) {
      ctx.note('This PDF is already well optimised, so no new file was created.');
      return { files: [] };
    }
    noteProtection(ctx, pdf);
    return { files: [{ file, name: `${ctx.outputName}.pdf` }] };
  },
};
