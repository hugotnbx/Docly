import { writeFile } from 'node:fs/promises';
import path from 'node:path';
import { parsePageRange } from '../../../shared/page-range';
import { DoclyError } from '../core/errors';
import { breathe, checkCancelled, type Operation } from '../core/operation';
import { preparePdf, withPdf } from '../core/pdf-input';

export const noText = () => new DoclyError('no-text', 'This PDF contains no text.', 'It is probably a scan. Docly does not include text recognition (OCR).');

export const pdfToText: Operation<'pdf-to-text'> = {
  id: 'pdf-to-text',
  suffix: '',
  async run(ctx, [input], o) {
    const pdf = await preparePdf(ctx, input, 'extract');
    const pages = parsePageRange(o.pages, pdf.pageCount);
    const parts: string[] = [];
    let empty = 0;
    await withPdf(pdf.file, async (doc) => {
      for (const [i, n] of pages.entries()) {
        checkCancelled(ctx.signal);
        ctx.progress((0.95 * i) / pages.length, `Page ${i + 1} of ${pages.length}`);
        const text = doc.text(n - 1).trimEnd();
        if (!text.trim()) empty++;
        parts.push(text);
        await breathe();
      }
    });
    if (empty === pages.length) throw noText();
    if (empty) ctx.note(`${empty} page${empty === 1 ? ' has' : 's have'} no text and may be scanned.`);
    const file = path.join(ctx.workDir, 'text.txt');
    // The BOM makes older Windows apps read accents correctly.
    await writeFile(file, '\ufeff' + parts.join('\n\n').replace(/\n/g, '\r\n') + '\r\n', 'utf8');
    return { files: [{ file, name: `${ctx.outputName}.txt` }] };
  },
};
