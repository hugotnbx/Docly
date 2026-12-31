import { randomUUID } from 'node:crypto';
import { stat } from 'node:fs/promises';
import path from 'node:path';
import sharp from 'sharp';
import type { PdfInfo } from '../../shared/contracts';
import { DoclyError } from './core/errors';
import { assertPdf } from './core/pdf-input';
import { imageThumbnail } from './tools/images';
import { pdfium } from './tools/pdfium';

/** Read-only access to documents for thumbnails and the viewer. */
const known = new Map<string, { path: string; password?: string }>();

function pdfDate(value: string): string {
  const m = /^D?:?(\d{4})(\d{2})?(\d{2})?(\d{2})?(\d{2})?(\d{2})?/.exec(value);
  return m ? `${m[1]}-${m[2] ?? '01'}-${m[3] ?? '01'}T${m[4] ?? '00'}:${m[5] ?? '00'}:${m[6] ?? '00'}` : '';
}

/** Documents are opened per request, so files are never left locked while the user works. */
async function open(docId: string) {
  const entry = known.get(docId);
  if (!entry) throw new DoclyError('not-found', 'This document is no longer open.');
  return (await pdfium()).open(entry.path, entry.password);
}

let turn: Promise<unknown> = Promise.resolve();
/**
 * Pages are finished one by one. Rendering blocks this process, so starting them all together
 * would hold back the first picture until the last page is drawn. The pause lets other requests in.
 */
function inTurn<T>(work: () => Promise<T>): Promise<T> {
  const result = turn.then(work);
  turn = result.catch(() => {}).then(() => new Promise((r) => setImmediate(r)));
  return result;
}

export const preview = {
  async open(file: string, password?: string): Promise<PdfInfo> {
    await assertPdf(file);
    const { size } = await stat(file);
    const doc = (await pdfium()).open(file, password);
    try {
      const docId = randomUUID();
      known.set(docId, { path: file, password });
      if (known.size > 200) known.delete(known.keys().next().value!);
      return {
        docId, path: file, name: path.basename(file), size, version: doc.version(), encrypted: doc.isEncrypted(),
        pages: Array.from({ length: doc.pageCount }, (_, i) => doc.pageSize(i)),
        metadata: {
          title: doc.meta('Title'), author: doc.meta('Author'), subject: doc.meta('Subject'), keywords: doc.meta('Keywords'),
          creator: doc.meta('Creator'), producer: doc.meta('Producer'), created: pdfDate(doc.meta('CreationDate')), modified: pdfDate(doc.meta('ModDate')),
        },
      };
    } finally { doc.close(); }
  },
  page: (docId: string, index: number, width: number): Promise<Buffer> => inTurn(async () => {
    const doc = await open(docId);
    try {
      const size = doc.pageSize(index);
      const w = Math.min(4000, Math.max(16, Math.round(width)));
      const raw = doc.render(index, w, (w * size.height) / size.width);
      return await sharp(raw.data, { raw: { width: raw.width, height: raw.height, channels: 4 } }).removeAlpha().webp({ quality: 88, effort: 1 }).toBuffer();
    } finally { doc.close(); }
  }),
  image: (file: string, width: number) => imageThumbnail(file, Math.min(1600, Math.max(16, width))),
};
