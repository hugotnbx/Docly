import { readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import * as fontkit from 'fontkit';
import { PDFDocument, rgb, type PDFFont, type PDFPage, type RGB } from '@cantoo/pdf-lib';
import { fontPath } from './config';
import { DoclyError } from './errors';
import { breathe, checkCancelled, type OpContext } from './operation';
import { qpdfRange } from './pages';
import { withPdf, type PreparedPdf } from './pdf-input';
import type { TrimArea } from '../tools/pdfium';
import { qpdf } from '../tools/qpdf';

export const MM = 72 / 25.4;

export function parseColor(hex: string): RGB {
  const m = /^#?([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(hex);
  if (!m) throw new DoclyError('invalid-options', 'The colour is not valid.');
  return rgb(parseInt(m[1], 16) / 255, parseInt(m[2], 16) / 255, parseInt(m[3], 16) / 255);
}

/** Embeds the bundled Unicode font (Latin, Greek, Cyrillic, Hebrew). */
export async function embedFont(doc: PDFDocument, texts: string[], file = 'LiberationSans-Regular.ttf', own = false): Promise<PDFFont> {
  const bytes = await readFile(fontPath(file, own));
  doc.registerFontkit(fontkit as unknown as Parameters<PDFDocument['registerFontkit']>[0]);
  const font = await doc.embedFont(bytes, { subset: true, features: { liga: false } });
  const known = new Set(font.getCharacterSet());
  const missing = [...new Set(texts.join(''))].filter((c) => !known.has(c.codePointAt(0)!) && !/\s/.test(c));
  if (missing.length) {
    throw new DoclyError('unsupported', `These characters cannot be written in this font: ${missing.slice(0, 10).join(' ')}`, 'Remove them, or use another font if you can choose one. Emoji are not supported.');
  }
  return font;
}

/**
 * Draws on a transparent PDF with matching page sizes, then lays it over (or under) the original
 * with qpdf. Page rotation is handled by qpdf and the original content is left untouched.
 */
export async function stampPdf(
  ctx: OpContext, pdf: PreparedPdf,
  draw: (overlay: PDFDocument) => Promise<(page: PDFPage, index: number, area: TrimArea) => void>,
  { behind = false, pages }: { behind?: boolean; /** 1-based. Missing means every page. */ pages?: number[] } = {},
): Promise<string> {
  const overlay = await PDFDocument.create();
  const paint = await draw(overlay);
  const targets = pages ? [...new Set(pages)].sort((a, b) => a - b).map((p) => p - 1) : Array.from({ length: pdf.pageCount }, (_, i) => i);
  await withPdf(pdf.file, async (doc) => {
    for (const [n, i] of targets.entries()) {
      checkCancelled(ctx.signal);
      const area = doc.trimArea(i);
      paint(overlay.addPage([area.width, area.height]), i, area);
      if (n % 25 === 0) { ctx.progress(0.1 + (0.5 * n) / targets.length, `Page ${i + 1} of ${doc.pageCount}`); await breathe(); }
    }
  });
  const overlayFile = path.join(ctx.workDir, 'overlay.pdf');
  await writeFile(overlayFile, await overlay.save());
  ctx.progress(0.7, 'Applying to the document');
  const out = path.join(ctx.workDir, 'stamped.pdf');
  await qpdf([pdf.file, behind ? '--underlay' : '--overlay', overlayFile, ...(pages ? [`--to=${qpdfRange(targets.map((i) => i + 1))}`] : []), '--', out], ctx.signal);
  return out;
}
