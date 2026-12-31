import path from 'node:path';
import { writeFile } from 'node:fs/promises';
import sharp from 'sharp';
import { AlignmentType, BorderStyle, Document, HeadingLevel, ImageRun, Packer, Paragraph, Table, TableCell, TableRow, TabStopType, TextRun, WidthType, type ISectionOptions } from 'docx';
import { parsePageRange } from '../../../shared/page-range';
import { breathe, checkCancelled, type Operation } from '../core/operation';
import { preparePdf, withPdf } from '../core/pdf-input';
import { analysePage, familyName, headingSizes, type Block, type PageInput, type Paragraph as P } from '../layout/analyse';
import { noText } from './pdf-to-text';

const TW = 20; // twips per point
const HEADINGS = [undefined, HeadingLevel.HEADING_1, HeadingLevel.HEADING_2, HeadingLevel.HEADING_3];
const ALIGN = { left: AlignmentType.LEFT, center: AlignmentType.CENTER, right: AlignmentType.RIGHT, justify: AlignmentType.BOTH };
// Control characters are not allowed in XML and would make Word reject the file.
const clean = (s: string) => s.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\ufffe\uffff]/g, '');

function paragraph(p: P, pageBreak: boolean): Paragraph {
  return new Paragraph({
    heading: HEADINGS[p.heading], alignment: ALIGN[p.align], pageBreakBefore: pageBreak,
    bullet: p.bullet ? { level: 0 } : undefined,
    indent: p.bullet ? undefined : { left: Math.round(p.indent * TW) },
    tabStops: p.tabs.map((t) => ({ type: t.right ? TabStopType.RIGHT : TabStopType.LEFT, position: Math.round(t.at * TW) })),
    spacing: { before: Math.round(p.spaceBefore * TW), after: 0 },
    children: p.runs.flatMap((r) => clean(r.text).split('\t').map((text, i) => new TextRun({
      text: i ? `\t${text}` : text, font: familyName(r.font), size: Math.max(2, Math.round(r.size * 2)), bold: r.bold, italics: r.italic, color: r.color,
    }))),
  });
}

export const pdfToDocx: Operation<'pdf-to-docx'> = {
  id: 'pdf-to-docx',
  suffix: '',
  async run(ctx, [input], o) {
    const pdf = await preparePdf(ctx, input, 'extract');
    const numbers = parsePageRange(o.pages, pdf.pageCount);
    const pages: PageInput[] = [];
    await withPdf(pdf.file, async (doc) => {
      for (const [i, n] of numbers.entries()) {
        checkCancelled(ctx.signal);
        ctx.progress((0.6 * i) / numbers.length, `Reading page ${i + 1} of ${numbers.length}`);
        pages.push({ ...doc.pageSize(n - 1), chars: doc.chars(n - 1), rules: doc.rules(n - 1), images: o.includeImages ? doc.images(n - 1, true) : [] });
        await breathe();
      }
    });
    if (!pages.some((p) => p.chars.some((c) => c.text.trim()))) throw noText();
    const scanned = pages.filter((p) => !p.chars.some((c) => c.text.trim())).length;
    if (scanned) ctx.note(`${scanned} page${scanned === 1 ? ' has' : 's have'} no text and may be scanned.`);
    ctx.note('Word files are rebuilt from the PDF, so complex layouts can differ from the original.');

    const fonts = headingSizes(pages);
    const sections: { width: number; height: number; margins: { left: number; right: number; top: number; bottom: number }; children: (Paragraph | Table)[] }[] = [];
    for (const [i, page] of pages.entries()) {
      checkCancelled(ctx.signal);
      ctx.progress(0.6 + (0.3 * i) / pages.length, `Rebuilding page ${i + 1} of ${pages.length}`);
      await breathe();
      const { blocks, margins } = analysePage(page, fonts);
      let section = sections.at(-1);
      const fresh = !section || Math.abs(section.width - page.width) > 2 || Math.abs(section.height - page.height) > 2;
      if (fresh) sections.push((section = { width: page.width, height: page.height, margins, children: [] }));
      else for (const k of ['left', 'right', 'top', 'bottom'] as const) section!.margins[k] = Math.min(section!.margins[k], margins[k]);
      let breakBefore = !fresh;
      if (breakBefore && blocks[0]?.kind !== 'paragraph') { section!.children.push(new Paragraph({ pageBreakBefore: true, spacing: { before: 0, after: 0 } })); breakBefore = false; }
      for (const b of blocks) {
        for (const child of await render(b, page, breakBefore)) section!.children.push(child);
        breakBefore = false;
      }
    }
    const document = new Document({
      creator: 'Docly', title: ctx.outputName,
      sections: sections.map((s): ISectionOptions => ({
        properties: { page: { size: { width: Math.round(s.width * TW), height: Math.round(s.height * TW) }, margin: { left: s.margins.left * TW | 0, right: s.margins.right * TW | 0, top: s.margins.top * TW | 0, bottom: s.margins.bottom * TW | 0 } } },
        children: s.children,
      })),
    });
    ctx.progress(0.95, 'Writing the document');
    const file = path.join(ctx.workDir, 'document.docx');
    await writeFile(file, await Packer.toBuffer(document));
    return { files: [{ file, name: `${ctx.outputName}.docx` }] };
  },
};

async function render(b: Block, page: PageInput, pageBreak: boolean): Promise<(Paragraph | Table)[]> {
  if (b.kind === 'paragraph') return [paragraph(b, pageBreak)];
  if (b.kind === 'picture') {
    const { bitmap, w, h, x } = b.image;
    if (!bitmap) return [];
    const img = sharp(bitmap.data, { raw: { width: bitmap.width, height: bitmap.height, channels: 4 } });
    const opaque = (await img.clone().stats()).isOpaque;
    const sized = img.resize(Math.min(bitmap.width, Math.ceil((w / 72) * 220)), null, { withoutEnlargement: true });
    const data = await (opaque ? sized.jpeg({ quality: 88 }) : sized.png()).toBuffer();
    const scale = Math.min(1, (page.width - 40) / w, (page.height - 80) / h);
    const mid = x + w / 2;
    return [new Paragraph({
      alignment: Math.abs(mid - page.width / 2) < page.width * 0.05 ? AlignmentType.CENTER : mid > page.width * 0.6 ? AlignmentType.RIGHT : AlignmentType.LEFT,
      children: [new ImageRun({ type: opaque ? 'jpg' : 'png', data, transformation: { width: Math.round((w * scale * 96) / 72), height: Math.round((h * scale * 96) / 72) } })],
    })];
  }
  const line = { style: BorderStyle.SINGLE, size: 4, color: '808080' };
  const widths = b.columns.map((c) => Math.round(c * TW));
  return [new Table({
    columnWidths: widths, width: { size: widths.reduce((a, c) => a + c, 0), type: WidthType.DXA },
    borders: { top: line, bottom: line, left: line, right: line, insideHorizontal: line, insideVertical: line },
    rows: b.rows.map((row) => new TableRow({
      children: row.map((cell, i) => new TableCell({
        width: { size: widths[i], type: WidthType.DXA }, margins: { left: 80, right: 80, top: 40, bottom: 40 },
        children: cell.length ? cell.map((p) => paragraph({ ...p, heading: 0, indent: 0 }, false)) : [new Paragraph({})],
      })),
    })),
  }), new Paragraph({ spacing: { before: 0, after: 0 } })];
}
