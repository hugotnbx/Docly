import path from 'node:path';
import { PDFImage, degrees, type PDFFont, type PDFPage } from '@cantoo/pdf-lib';
import type { Anchor } from '../../../shared/contracts';
import { parsePageRange } from '../../../shared/page-range';
import { DoclyError } from '../core/errors';
import type { Operation } from '../core/operation';
import { noteProtection, preparePdf } from '../core/pdf-input';
import { MM, embedFont, parseColor, stampPdf } from '../core/stamp';
import { loadImage } from '../tools/images';

type Size = { width: number; height: number };

/** Lower-left corner of a box anchored inside the page. */
export function anchorPoint(anchor: Anchor, page: Size, box: Size, margin: number): { x: number; y: number } {
  const x = anchor.endsWith('left') ? margin : anchor.endsWith('right') ? page.width - margin - box.width : (page.width - box.width) / 2;
  const y = anchor.startsWith('top') ? page.height - margin - box.height : anchor.startsWith('bottom') ? margin : (page.height - box.height) / 2;
  return { x, y };
}

export const watermark: Operation<'watermark'> = {
  id: 'watermark',
  suffix: ' - watermarked',
  async run(ctx, [input], o) {
    const text = o.text.trim();
    if (o.type === 'text' && !text) throw new DoclyError('invalid-options', 'Enter the watermark text.');
    if (o.type === 'image' && !o.imagePath) throw new DoclyError('invalid-options', 'Choose a watermark image.');
    const color = parseColor(o.color);
    const opacity = Math.min(1, Math.max(0.02, o.opacity));
    const pdf = await preparePdf(ctx, input, 'modify');
    noteProtection(ctx, pdf);
    const selected = new Set(parsePageRange(o.pages, pdf.pageCount));
    const file = await stampPdf(ctx, pdf, async (overlay) => {
      let font: PDFFont | undefined;
      let image: PDFImage | undefined;
      if (o.type === 'text') font = await embedFont(overlay, [text], 'LiberationSans-Bold.ttf');
      else {
        const img = await loadImage(o.imagePath);
        image = await overlay.embedPng(await img.frame(0).resize(2000, 2000, { fit: 'inside', withoutEnlargement: true }).toColourspace('srgb').png().toBuffer());
      }
      const angle = (o.angle * Math.PI) / 180;
      const [cos, sin] = [Math.cos(angle), Math.sin(angle)];
      return (page, index, size) => {
        if (!selected.has(index + 1)) return;
        const width = (size.width * Math.min(150, Math.max(3, o.scale))) / 100;
        const fontSize = font ? width / font.widthOfTextAtSize(text, 1) : 0;
        const height = font ? fontSize * 0.72 : (width * image!.height) / image!.width;
        // Draws with its centre at (cx, cy), rotated around that centre.
        const draw = (cx: number, cy: number) => {
          const x = cx - (width / 2) * cos + (height / 2) * sin;
          const y = cy - (width / 2) * sin - (height / 2) * cos;
          if (font) page.drawText(text, { x, y, size: fontSize, font, color, opacity, rotate: degrees(o.angle) });
          else page.drawImage(image!, { x, y, width, height, opacity, rotate: degrees(o.angle) });
        };
        const box = { width: Math.abs(width * cos) + Math.abs(height * sin), height: Math.abs(width * sin) + Math.abs(height * cos) };
        if (o.position === 'tile') {
          const stepX = Math.max(40, box.width * 1.25);
          const stepY = Math.max(40, box.height * 1.4);
          for (let y = stepY / 2; y < size.height + stepY; y += stepY) for (let x = stepX / 2; x < size.width + stepX; x += stepX) draw(x, y);
        } else {
          const p = anchorPoint(o.position, size, box, 10 * MM);
          draw(p.x + box.width / 2, p.y + box.height / 2);
        }
      };
    }, { behind: o.behind });
    return { files: [{ file, name: `${ctx.outputName}.pdf` }] };
  },
};

export const pageNumbers: Operation<'page-numbers'> = {
  id: 'page-numbers',
  suffix: ' - numbered',
  async run(ctx, [input], o) {
    if (!o.format.includes('{n}')) throw new DoclyError('invalid-options', 'The format must contain {n}, the page number.');
    const color = parseColor(o.color);
    const pdf = await preparePdf(ctx, input, 'modify');
    noteProtection(ctx, pdf);
    const shift = o.skipFirst ? 1 : 0;
    const total = pdf.pageCount - shift + o.startAt - 1;
    const label = (i: number) => o.format.replaceAll('{n}', String(i - shift + o.startAt)).replaceAll('{total}', String(total));
    const file = await stampPdf(ctx, pdf, async (overlay) => {
      const font = await embedFont(overlay, [o.format, '0123456789-']);
      return (page, index, size) => {
        if (index < shift) return;
        const text = label(index);
        const p = anchorPoint(o.position, size, { width: font.widthOfTextAtSize(text, o.fontSize), height: o.fontSize * 0.72 }, o.marginMm * MM);
        page.drawText(text, { ...p, size: o.fontSize, font, color });
      };
    });
    return { files: [{ file, name: `${ctx.outputName}.pdf` }] };
  },
};

export const headerFooter: Operation<'header-footer'> = {
  id: 'header-footer',
  suffix: ' - header',
  async run(ctx, [input], o) {
    const all = [...o.header, ...o.footer];
    if (!all.some((t) => t.trim())) throw new DoclyError('invalid-options', 'Enter some header or footer text.');
    const color = parseColor(o.color);
    const pdf = await preparePdf(ctx, input, 'modify');
    noteProtection(ctx, pdf);
    const date = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium' }).format(new Date());
    const name = path.parse(input.path).name;
    const fill = (t: string, i: number) => t.replaceAll('{page}', String(i + 1)).replaceAll('{total}', String(pdf.pageCount)).replaceAll('{date}', date).replaceAll('{file}', name);
    const file = await stampPdf(ctx, pdf, async (overlay) => {
      const font = await embedFont(overlay, [...all.map((t) => fill(t, 0)), '0123456789']);
      const line = (page: PDFPage, texts: string[], where: 'top' | 'bottom', index: number, size: Size) => {
        for (const [i, side] of (['left', 'center', 'right'] as const).entries()) {
          let text = fill(texts[i].trim(), index);
          if (!text) continue;
          const max = (size.width - 2 * o.marginMm * MM) * (texts.filter((t) => t.trim()).length > 1 ? 0.48 : 1);
          while (text.length > 1 && font.widthOfTextAtSize(text, o.fontSize) > max) text = `${text.replace(/…$/, '').slice(0, -1)}…`;
          const p = anchorPoint(`${where}-${side}`, size, { width: font.widthOfTextAtSize(text, o.fontSize), height: o.fontSize * 0.72 }, o.marginMm * MM);
          page.drawText(text, { ...p, size: o.fontSize, font, color });
        }
      };
      return (page, index, size) => { line(page, o.header, 'top', index, size); line(page, o.footer, 'bottom', index, size); };
    });
    return { files: [{ file, name: `${ctx.outputName}.pdf` }] };
  },
};
