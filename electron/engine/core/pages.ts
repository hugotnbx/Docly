import path from 'node:path';
import { writeFile } from 'node:fs/promises';
import { PDFDocument } from '@cantoo/pdf-lib';
import type { PageRef } from '../../../shared/contracts';
import { DoclyError } from './errors';
import type { OpContext } from './operation';
import type { PreparedPdf } from './pdf-input';
import { qpdf } from '../tools/qpdf';

/** Compact qpdf page list: consecutive pages become ranges, order and repeats are kept. */
export function qpdfRange(pages: number[]): string {
  const out: string[] = [];
  for (let i = 0; i < pages.length; ) {
    let j = i;
    while (j + 1 < pages.length && pages[j + 1] === pages[j] + 1) j++;
    out.push(i === j ? `${pages[i]}` : `${pages[i]}-${pages[j]}`);
    i = j + 1;
  }
  return out.join(',');
}

/** Builds a PDF from any mix of existing and blank pages. The first real source keeps its metadata. */
export async function assemblePages(ctx: OpContext, sources: PreparedPdf[], refs: PageRef[], outName = 'assembled.pdf'): Promise<string> {
  if (!refs.length) throw new DoclyError('invalid-range', 'The document would have no pages.', 'Keep at least one page.');
  const blanks = new Map<string, string>();
  const groups: { file: string; pages: number[] }[] = [];
  const turns = new Map<number, number[]>();
  for (const [i, ref] of refs.entries()) {
    let file: string;
    let page = 1;
    if (ref.kind === 'blank') {
      const w = Math.min(14400, Math.max(3, ref.width));
      const h = Math.min(14400, Math.max(3, ref.height));
      const key = `${w.toFixed(1)}x${h.toFixed(1)}`;
      if (!blanks.has(key)) {
        const doc = await PDFDocument.create();
        doc.addPage([w, h]);
        const target = path.join(ctx.workDir, `blank-${blanks.size}.pdf`);
        await writeFile(target, await doc.save());
        blanks.set(key, target);
      }
      file = blanks.get(key)!;
    } else {
      const source = sources[ref.source];
      if (!source || !Number.isInteger(ref.page) || ref.page < 1 || ref.page > source.pageCount) {
        throw new DoclyError('invalid-range', `Page ${ref.page} does not exist in this document.`);
      }
      file = source.file;
      page = ref.page;
      if (ref.rotate) turns.set(ref.rotate, [...(turns.get(ref.rotate) ?? []), i + 1]);
    }
    const last = groups.at(-1);
    if (last?.file === file) last.pages.push(page);
    else groups.push({ file, pages: [page] });
  }
  const first = refs.find((r) => r.kind === 'page');
  const primary = first?.kind === 'page' ? sources[first.source].file : '--empty';
  const out = path.join(ctx.workDir, outName);
  await qpdf([
    primary, '--pages', ...groups.flatMap((g) => [g.file, qpdfRange(g.pages)]), '--',
    ...[...turns].map(([angle, pages]) => `--rotate=+${angle}:${qpdfRange(pages)}`), out,
  ], ctx.signal);
  return out;
}
