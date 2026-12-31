import { readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import * as fontkit from 'fontkit';
import { PDFDocument, rgb, type PDFFont, type PDFPage, type RGB } from '@cantoo/pdf-lib';
import { fontPath } from './config';
import { DoclyError } from './errors';
import { breathe, checkCancelled, type OpContext } from './operation';
import { withPdf, type PreparedPdf } from './pdf-input';
import { qpdf } from '../tools/qpdf';

export const MM = 72 / 25.4;

export function parseColor(hex: string): RGB {
  const m = /^#?([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(hex);
  if (!m) throw new DoclyError('invalid-options', 'The colour is not valid.');
  return rgb(parseInt(m[1], 16) / 255, parseInt(m[2], 16) / 255, parseInt(m[3], 16) / 255);
}

/** Embeds the bundled Unicode font (Latin, Greek, Cyrillic, Hebrew). */
export async function embedFont(doc: PDFDocument, texts: string[], bold = false): Promise<PDFFont> {
  const bytes = await readFile(fontPath(bold ? 'LiberationSans-Bold.ttf' : 'LiberationSans-Regular.ttf'));
  doc.registerFontkit(fontkit as unknown as Parameters<PDFDocument['registerFontkit']>[0]);
  const font = await doc.embedFont(bytes, { subset: true });
  const known = new Set(font.getCharacterSet());
  const missing = [...new Set(texts.join(''))].filter((c) => !known.has(c.codePointAt(0)!) && !/\s/.test(c));
  if (missing.length) {
    throw new DoclyError('unsupported', `These characters cannot be written on the page: ${missing.slice(0, 10).join(' ')}`, 'Emoji and some non-European scripts are not supported here.');
  }
  return font;
}

/**
 * Draws on a transparent PDF with matching page sizes, then lays it over (or under) the original
 * with qpdf. Page rotation is handled by qpdf and the original content is left untouched.
 */
export async function stampPdf(
  ctx: OpContext, pdf: PreparedPdf,
  draw: (overlay: PDFDocument) => Promise<(page: PDFPage, index: number, size: { width: number; height: number }) => void>,
  behind = false,
): Promise<string> {
  const overlay = await PDFDocument.create();
  const paint = await draw(overlay);
  await withPdf(pdf.file, async (doc) => {
    for (let i = 0; i < doc.pageCount; i++) {
      checkCancelled(ctx.signal);
      const size = doc.trimSize(i);
      const page = overlay.addPage([size.width, size.height]);
      paint(page, i, size);
      if (i % 25 === 0) { ctx.progress(0.1 + (0.5 * i) / doc.pageCount, `Page ${i + 1} of ${doc.pageCount}`); await breathe(); }
    }
  });
  const overlayFile = path.join(ctx.workDir, 'overlay.pdf');
  await writeFile(overlayFile, await overlay.save());
  ctx.progress(0.7, 'Applying to the document');
  const out = path.join(ctx.workDir, 'stamped.pdf');
  await qpdf([pdf.file, behind ? '--underlay' : '--overlay', overlayFile, '--', out], ctx.signal);
  return out;
}
