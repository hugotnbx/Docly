import path from 'node:path';
import { writeFile } from 'node:fs/promises';
import { readFile } from 'node:fs/promises';
import { PDFDocument, clip, closePath, endPath, lineTo, moveTo, popGraphicsState, pushGraphicsState } from '@cantoo/pdf-lib';
import type { ImagesToPdfOptions, PageSizeId } from '../../../shared/contracts';
import { DoclyError } from '../core/errors';
import { breathe, checkCancelled, type Operation } from '../core/operation';
import { MM } from '../core/stamp';
import { loadImage, type LoadedImage } from '../tools/images';
import { qpdf } from '../tools/qpdf';

export const PAGE_SIZES: Record<Exclude<PageSizeId, 'fit'>, [number, number]> = {
  a3: [841.89, 1190.55], a4: [595.28, 841.89], a5: [419.53, 595.28], letter: [612, 792], legal: [612, 1008],
};
const GRID: Record<number, [number, number]> = { 1: [1, 1], 2: [1, 2], 4: [2, 2], 6: [2, 3] };
const CHUNK = 20; // Images held in memory at once.

export interface Box { x: number; y: number; width: number; height: number }

/** Where an image lands in its cell. Pure, so it can be unit tested. */
export function placeImage(img: { width: number; height: number }, cell: Box, fit: ImagesToPdfOptions['fit'], pointsPerPixel: number): Box {
  const contain = Math.min(cell.width / img.width, cell.height / img.height);
  const scale = fit === 'cover' ? Math.max(cell.width / img.width, cell.height / img.height)
    : fit === 'original' ? Math.min(pointsPerPixel, contain) : contain;
  const width = img.width * scale;
  const height = img.height * scale;
  return { x: cell.x + (cell.width - width) / 2, y: cell.y + (cell.height - height) / 2, width, height };
}

/** Encodes for the PDF. Untouched JPEGs are embedded as they are, with no quality loss. */
async function encode(file: string, img: LoadedImage, frame: number, quality: number): Promise<{ jpeg: boolean; data: Buffer }> {
  try {
    if (img.type === 'jpeg' && img.upright && !img.cmyk && quality >= 85) return { jpeg: true, data: await readFile(file) };
    const pipeline = img.frame(frame).toColourspace('srgb');
    if (quality >= 100) return { jpeg: false, data: await pipeline.png({ compressionLevel: 6 }).toBuffer() };
    return { jpeg: true, data: await pipeline.flatten({ background: '#ffffff' }).jpeg({ quality, mozjpeg: true, chromaSubsampling: quality >= 90 ? '4:4:4' : '4:2:0' }).toBuffer() };
  } catch (cause) {
    throw new DoclyError('corrupted', `“${path.basename(file)}” is damaged and could not be read.`, undefined, { cause });
  }
}

export const imagesToPdf: Operation<'images-to-pdf'> = {
  id: 'images-to-pdf',
  suffix: '',
  async run(ctx, inputs, o) {
    if (!inputs.length) throw new DoclyError('invalid-options', 'Add at least one image.');
    const items: { file: string; img: LoadedImage; frame: number }[] = [];
    for (const [i, input] of inputs.entries()) {
      checkCancelled(ctx.signal);
      ctx.progress((0.1 * i) / inputs.length, `Reading ${path.basename(input.path)}`);
      let img: LoadedImage;
      try { img = await loadImage(input.path); } catch (e) {
        if (e instanceof DoclyError && inputs.length > 1) throw new DoclyError(e.code, `“${path.basename(input.path)}”: ${e.message}`, 'Remove this image and try again.', { cause: e });
        throw e;
      }
      const all = img.type === 'tiff' || o.gifFrames === 'all';
      const frames = all ? img.frames : 1;
      for (let f = 0; f < frames; f++) items.push({ file: input.path, img, frame: f });
      if (!all && img.frames > 1) ctx.note(`“${path.basename(input.path)}” is animated: only its first frame was used.`);
    }

    const perPage = o.pageSize === 'fit' ? 1 : o.perPage;
    const [cols, rows] = GRID[perPage] ?? GRID[1];
    const margin = Math.max(0, o.marginMm) * MM;
    const gap = perPage > 1 ? 4 * MM : 0;
    const parts: string[] = [];
    let done = 0;
    for (let start = 0; start < items.length; ) {
      const doc = await PDFDocument.create();
      doc.setProducer('Docly');
      doc.setCreator('Docly');
      const chunkEnd = Math.min(items.length, start + Math.ceil(CHUNK / perPage) * perPage);
      for (; start < chunkEnd; start += perPage) {
        const group = items.slice(start, start + perPage);
        const ppi = (i: LoadedImage) => 72 / (i.density && i.density >= 50 ? i.density : 96);
        let size: [number, number];
        if (o.pageSize === 'fit') {
          const { img } = group[0];
          size = [Math.min(14400, img.width * ppi(img) + 2 * margin), Math.min(14400, img.height * ppi(img) + 2 * margin)];
        } else {
          size = [...PAGE_SIZES[o.pageSize]] as [number, number];
          const landscape = o.orientation === 'landscape' || (o.orientation === 'auto' && perPage === 1 && group[0].img.width > group[0].img.height);
          if (landscape) size.reverse();
        }
        const grid = size[0] > size[1] ? [rows, cols] : [cols, rows];
        const cellW = (size[0] - 2 * margin - gap * (grid[0] - 1)) / grid[0];
        const cellH = (size[1] - 2 * margin - gap * (grid[1] - 1)) / grid[1];
        if (cellW < 10 || cellH < 10) throw new DoclyError('invalid-options', 'The margins leave no room for the image.', 'Use smaller margins.');
        const page = doc.addPage(size);
        for (const [n, item] of group.entries()) {
          checkCancelled(ctx.signal);
          ctx.progress(0.1 + (0.75 * done) / items.length, `Image ${done + 1} of ${items.length}`);
          const { jpeg, data } = await encode(item.file, item.img, item.frame, o.quality);
          const embedded = jpeg ? await doc.embedJpg(data) : await doc.embedPng(data);
          const cell: Box = {
            x: margin + (n % grid[0]) * (cellW + gap),
            y: size[1] - margin - cellH - Math.floor(n / grid[0]) * (cellH + gap),
            width: cellW, height: cellH,
          };
          const box = placeImage(embedded, cell, o.pageSize === 'fit' ? 'contain' : o.fit, ppi(item.img));
          page.pushOperators(pushGraphicsState(), moveTo(cell.x, cell.y), lineTo(cell.x + cell.width, cell.y),
            lineTo(cell.x + cell.width, cell.y + cell.height), lineTo(cell.x, cell.y + cell.height), closePath(), clip(), endPath());
          page.drawImage(embedded, box);
          page.pushOperators(popGraphicsState());
          done++;
          await breathe();
        }
      }
      const part = path.join(ctx.workDir, `part-${parts.length}.pdf`);
      await writeFile(part, await doc.save());
      parts.push(part);
    }
    ctx.progress(0.9, 'Finishing');
    let file = parts[0];
    if (parts.length > 1) {
      file = path.join(ctx.workDir, 'images.pdf');
      await qpdf([parts[0], '--pages', ...parts, '--', file], ctx.signal);
    }
    return { files: [{ file, name: `${ctx.outputName}.pdf` }] };
  },
};
