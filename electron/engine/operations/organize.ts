import path from 'node:path';
import type { PageRef } from '../../../shared/contracts';
import { parsePageRange } from '../../../shared/page-range';
import { DoclyError } from '../core/errors';
import { checkCancelled, type Operation } from '../core/operation';
import type { Staged } from '../core/output';
import { assemblePages, qpdfRange } from '../core/pages';
import { noteProtection, preparePdf, withPdf, type PreparedPdf } from '../core/pdf-input';
import { qpdf } from '../tools/qpdf';

export const merge: Operation<'merge'> = {
  id: 'merge',
  suffix: ' - merged',
  async run(ctx, inputs) {
    if (inputs.length < 2) throw new DoclyError('invalid-options', 'Add at least two PDF files to merge.');
    const pdfs: PreparedPdf[] = [];
    const refs: PageRef[] = [];
    for (const [i, input] of inputs.entries()) {
      ctx.progress((0.5 * i) / inputs.length, `Reading ${path.basename(input.path)}`);
      try {
        const pdf = await preparePdf(ctx, input, 'modify');
        for (const page of parsePageRange(input.pages, pdf.pageCount)) refs.push({ kind: 'page', source: i, page, rotate: 0 });
        pdfs.push(pdf);
      } catch (e) {
        if (e instanceof DoclyError && e.code !== 'cancelled') throw new DoclyError(e.code, `“${path.basename(input.path)}”: ${e.message}`, e.hint, { cause: e });
        throw e;
      }
    }
    noteProtection(ctx, ...pdfs);
    ctx.progress(0.6, `Merging ${refs.length} pages`);
    return { files: [{ file: await assemblePages(ctx, pdfs, refs), name: `${ctx.outputName}.pdf` }] };
  },
};

export const assemble: Operation<'assemble'> = {
  id: 'assemble',
  suffix: ' - edited',
  async run(ctx, inputs, o) {
    const pdfs: PreparedPdf[] = [];
    for (const input of inputs) pdfs.push(await preparePdf(ctx, input, 'modify'));
    noteProtection(ctx, ...pdfs);
    ctx.progress(0.4, `Writing ${o.pages.length} pages`);
    return { files: [{ file: await assemblePages(ctx, pdfs, o.pages), name: `${ctx.outputName}.pdf` }] };
  },
};

export const split: Operation<'split'> = {
  id: 'split',
  suffix: '',
  async run(ctx, [input], o) {
    const pdf = await preparePdf(ctx, input, 'modify');
    noteProtection(ctx, pdf);
    let groups: { pages: number[]; label: string }[];
    const digits = String(pdf.pageCount).length;
    const pad = (n: number) => String(n).padStart(digits, '0');
    const label = (p: number[]) => (p.length === 1 ? `page ${pad(p[0])}` : `pages ${qpdfRange(p).replaceAll(',', ', ')}`);
    if (o.mode === 'ranges') {
      const ranges = o.ranges.filter((r) => r.trim());
      if (!ranges.length) throw new DoclyError('invalid-range', 'Enter at least one page range.', 'For example: 1-3');
      groups = ranges.map((r) => { const pages = parsePageRange(r, pdf.pageCount); return { pages, label: label(pages) }; });
    } else {
      const size = o.mode === 'single' ? 1 : Math.floor(o.every);
      if (!(size >= 1)) throw new DoclyError('invalid-options', 'Enter how many pages each file should have.');
      if (size >= pdf.pageCount) throw new DoclyError('invalid-options', `This document has only ${pdf.pageCount} page${pdf.pageCount === 1 ? '' : 's'}, so there is nothing to split.`);
      groups = [];
      for (let p = 1; p <= pdf.pageCount; p += size) {
        const pages = Array.from({ length: Math.min(size, pdf.pageCount - p + 1) }, (_, i) => p + i);
        groups.push({ pages, label: size === 1 ? `page ${pad(p)}` : `pages ${pad(p)}-${pad(pages.at(-1)!)}` });
      }
    }
    const files: Staged[] = [];
    if (o.mode !== 'ranges') {
      // One qpdf run writes every part, which is far faster than one run per part.
      ctx.progress(0.2, `Writing ${groups.length} files`);
      const size = groups[0].pages.length;
      await qpdf([`--split-pages=${size}`, pdf.file, path.join(ctx.workDir, 'part-%d.pdf')], ctx.signal);
      for (const g of groups) {
        const range = size === 1 ? pad(g.pages[0]) : `${pad(g.pages[0])}-${pad(g.pages.at(-1)!)}`;
        files.push({ file: path.join(ctx.workDir, `part-${range}.pdf`), name: `${ctx.outputName} - ${g.label}.pdf` });
      }
    } else {
      for (const [i, g] of groups.entries()) {
        checkCancelled(ctx.signal);
        ctx.progress((0.9 * i) / groups.length, `File ${i + 1} of ${groups.length}`);
        const file = await assemblePages(ctx, [pdf], g.pages.map((page) => ({ kind: 'page', source: 0, page, rotate: 0 })), `part-${i}.pdf`);
        files.push({ file, name: `${ctx.outputName} - ${g.label.slice(0, 60)}.pdf` });
      }
    }
    return { files, subfolder: files.length > 1 ? `${ctx.outputName} - split` : undefined };
  },
};

export const rotate: Operation<'rotate'> = {
  id: 'rotate',
  suffix: ' - rotated',
  async run(ctx, [input], o) {
    const pdf = await preparePdf(ctx, input, 'modify');
    noteProtection(ctx, pdf);
    let pages = parsePageRange(o.pages, pdf.pageCount);
    if (o.mode !== 'rotate') {
      pages = await withPdf(pdf.file, (doc) => pages.filter((n) => {
        const { width, height } = doc.pageSize(n - 1);
        return o.mode === 'portrait' ? width > height + 1 : height > width + 1;
      }));
      if (!pages.length) throw new DoclyError('invalid-options', `Every selected page is already in ${o.mode}.`);
    }
    ctx.progress(0.4, `Rotating ${pages.length} page${pages.length === 1 ? '' : 's'}`);
    const file = path.join(ctx.workDir, 'rotated.pdf');
    const angle = o.mode === 'rotate' ? o.angle : 90;
    if (![90, 180, 270].includes(angle)) throw new DoclyError('invalid-options', 'Choose 90°, 180° or 270°.');
    await qpdf([pdf.file, `--rotate=+${angle}:${qpdfRange([...new Set(pages)])}`, '--', file].filter((a) => a !== '--'), ctx.signal);
    return { files: [{ file, name: `${ctx.outputName}.pdf` }] };
  },
};
