import path from 'node:path';
import sharp from 'sharp';
import { parsePageRange } from '../../../shared/page-range';
import { DoclyError } from '../core/errors';
import { breathe, checkCancelled, type Operation } from '../core/operation';
import type { Staged } from '../core/output';
import { preparePdf, withPdf } from '../core/pdf-input';

export const pdfToImages: Operation<'pdf-to-images'> = {
  id: 'pdf-to-images',
  suffix: '',
  async run(ctx, [input], o) {
    if (!(o.dpi >= 36 && o.dpi <= 1200)) throw new DoclyError('invalid-options', 'Choose a resolution between 36 and 1200 DPI.');
    const pdf = await preparePdf(ctx, input, 'extract');
    const pages = parsePageRange(o.pages, pdf.pageCount);
    const quality = Math.min(100, Math.max(1, Math.round(o.quality)));
    const combine = o.combine && o.format === 'tiff' && pages.length > 1;
    const digits = String(pdf.pageCount).length;
    const files: Staged[] = [];
    await withPdf(pdf.file, async (doc) => {
      for (const [i, n] of pages.entries()) {
        checkCancelled(ctx.signal);
        ctx.progress((0.95 * i) / pages.length, `Page ${i + 1} of ${pages.length}`);
        const size = doc.pageSize(n - 1);
        const raw = doc.render(n - 1, (size.width * o.dpi) / 72, (size.height * o.dpi) / 72);
        const img = sharp(raw.data, { raw: { width: raw.width, height: raw.height, channels: 4 } }).removeAlpha().withMetadata({ density: o.dpi });
        const file = path.join(ctx.workDir, `page-${i}.${o.format}`);
        if (o.format === 'webp' && Math.max(raw.width, raw.height) > 16383) throw new DoclyError('too-large', 'WEBP images cannot be larger than 16383 pixels.', 'Choose a lower DPI or another format.');
        if (o.format === 'jpg') await img.jpeg({ quality, chromaSubsampling: quality >= 90 ? '4:4:4' : '4:2:0' }).toFile(file);
        else if (o.format === 'png') await img.png().toFile(file);
        else if (o.format === 'webp') await img.webp({ quality }).toFile(file);
        else await img.tiff({ compression: 'deflate' }).toFile(file);
        const suffix = pdf.pageCount === 1 ? '' : ` - ${String(n).padStart(digits, '0')}`;
        files.push({ file, name: `${ctx.outputName}${suffix}.${o.format}` });
        await breathe();
      }
    });
    if (combine) {
      ctx.progress(0.96, 'Combining pages');
      const { width = 0, height = 0 } = await sharp(files[0].file).metadata();
      // A multi-page TIFF needs equal page sizes, so other pages are centred on the first page's size.
      const frames = await Promise.all(files.map((f) => sharp(f.file).resize(width, height, { fit: 'contain', background: '#ffffff' }).png().toBuffer()));
      const file = path.join(ctx.workDir, 'combined.tiff');
      await sharp(frames, { join: { animated: true }, limitInputPixels: false }).tiff({ compression: 'deflate' }).withMetadata({ density: o.dpi }).toFile(file);
      return { files: [{ file, name: `${ctx.outputName}.tiff` }] };
    }
    return { files, subfolder: files.length > 1 ? `${ctx.outputName} - images` : undefined };
  },
};
