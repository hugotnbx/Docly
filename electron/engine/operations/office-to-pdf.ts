import path from 'node:path';
import { copyFile, mkdir, readFile, writeFile } from 'node:fs/promises';
import { OFFICE_EXTENSIONS, extensionOf } from '../../../shared/contracts';
import { DoclyError } from '../core/errors';
import type { Operation } from '../core/operation';
import { officeConvert, validateOffice } from '../tools/office';

/** Text files carry no encoding label: honour a BOM, accept valid UTF-8, else assume Windows-1252. */
export function decodeText(data: Buffer): string {
  if (data[0] === 0xff && data[1] === 0xfe) return data.subarray(2).toString('utf16le');
  if (data[0] === 0xfe && data[1] === 0xff) return Buffer.from(data.subarray(2, data.length - (data.length % 2))).swap16().toString('utf16le');
  try { return new TextDecoder('utf-8', { fatal: true }).decode(data); } catch { return new TextDecoder('windows-1252').decode(data); }
}

export const officeToPdf: Operation<'office-to-pdf'> = {
  id: 'office-to-pdf',
  suffix: '',
  async run(ctx, [input], o) {
    const ext = extensionOf(input.path);
    if (!OFFICE_EXTENSIONS.includes(ext)) throw new DoclyError('unsupported', `.${ext} documents are not supported.`);
    await validateOffice(input.path, ext);
    ctx.progress(0.05, 'Waiting for the document converter');

    // Work on a copy with a plain name: no lock files next to the original, no odd characters.
    const copy = path.join(ctx.workDir, `document.${ext}`);
    let infilter: string | undefined;
    if (ext === 'txt' || ext === 'csv') {
      const text = decodeText(await readFile(input.path));
      if (text.includes('\0')) throw new DoclyError('corrupted', `This .${ext} file does not contain readable text.`);
      await writeFile(copy, text, 'utf8');
      if (ext === 'txt') infilter = 'Text (encoded):UTF8,LF,Liberation Mono,en-US';
      else {
        const first = text.slice(0, 4000).split('\n')[0];
        const sep = [';', '\t', ','].map((s) => [s, first.split(s).length] as const).sort((a, b) => b[1] - a[1])[0][0];
        infilter = `Text - txt - csv (StarCalc):${sep.charCodeAt(0)},34,76,1`;
      }
    } else {
      await copyFile(input.path, copy);
    }

    const calc = ['xlsx', 'xls', 'ods', 'csv'].includes(ext);
    const impress = ['pptx', 'ppt', 'odp'].includes(ext);
    const filter = calc ? 'calc_pdf_Export' : impress ? 'impress_pdf_Export' : 'writer_pdf_Export';
    const params: Record<string, { type: string; value: string }> = {};
    if (calc && o.sheetPerPage) params['SinglePageSheets'] = { type: 'boolean', value: 'true' };
    if (o.pdfA) params['SelectPdfVersion'] = { type: 'long', value: '2' };
    const target = `pdf:${filter}${Object.keys(params).length ? `:${JSON.stringify(params)}` : ''}`;
    const out = path.join(ctx.workDir, 'office');
    await mkdir(out);
    const file = await officeConvert(copy, target, out, { signal: ctx.signal, infilter, onStart: () => ctx.progress(0.3, 'Converting the document') });
    ctx.progress(0.9, 'Checking the result');
    return { files: [{ file, name: `${ctx.outputName}.pdf` }] };
  },
};
