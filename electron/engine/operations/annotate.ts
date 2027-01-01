import { BlendMode, LineCapStyle, LineJoinStyle, concatTransformationMatrix, popGraphicsState, pushGraphicsState, setLineJoin, type PDFFont, type PDFImage } from '@cantoo/pdf-lib';
import { isPngData, type Annotation, type TextRun } from '../../../shared/contracts';
import { BASELINE, FONTS, LINE_HEIGHT, boxOf, drawPath, fontFile, type Box } from '../../../shared/annotation-shapes';
import { DoclyError } from '../core/errors';
import { checkCancelled, type Operation } from '../core/operation';
import { noteProtection, preparePdf } from '../core/pdf-input';
import { embedFont, parseColor, stampPdf } from '../core/stamp';
import { loadImage } from '../tools/images';

type Text = Extract<Annotation, { kind: 'text' }>;
const fontOf = (r: TextRun) => fontFile(r.font, r.bold, r.italic);
const heightOf = (line: TextRun[]) => Math.max(...line.map((r) => r.size)) * LINE_HEIGHT;
const clamp = (n: number, min: number, max: number) => Math.min(max, Math.max(min, n));

function numbersOf(a: Annotation): number[] {
  if (a.kind === 'text') return [a.x, a.y, ...a.lines.flatMap((l) => (l.length ? l.map((r) => r.size) : [NaN]))];
  if (a.kind === 'ink') return [a.x, a.y, a.width, a.height, ...a.size.map((n) => 1 / n)];
  return a.kind === 'image' ? [a.x, a.y, a.width, a.height] : [a.width, ...a.points.flat()];
}
function areaOf(a: Annotation, fonts: Map<string, PDFFont>): Box {
  if (a.kind === 'draw') return boxOf(a.points);
  if (a.kind === 'image' || a.kind === 'ink') return a;
  const width = (l: TextRun[]) => l.reduce((n, r) => n + fonts.get(fontOf(r))!.widthOfTextAtSize(r.text, r.size), 0);
  return { x: a.x, y: a.y, width: Math.max(0, ...a.lines.map(width)), height: a.lines.reduce((n, l) => n + heightOf(l), 0) };
}

/** Writes text, pictures and drawings onto pages. The original content is not redrawn, and other pages are left alone. */
export const annotate: Operation<'annotate'> = {
  id: 'annotate',
  suffix: ' - annotated',
  async run(ctx, [input], { items }) {
    if (!items.length) throw new DoclyError('invalid-options', 'Add some text, an image, a drawing or a signature first.');
    if (items.some((a) => !numbersOf(a).every(Number.isFinite) || (a.kind === 'draw' && !a.points.length))) throw new DoclyError('invalid-options', 'Something on the page has an invalid position.');
    if (items.some((a) => a.kind === 'ink' && !/^M[MLQCZ\d .-]+$/.test(a.path))) throw new DoclyError('invalid-options', 'The signature is not valid.');
    const runs = items.filter((a): a is Text => a.kind === 'text').flatMap((a) => a.lines.flat());
    if (runs.some((r) => !Object.hasOwn(FONTS, r.font) || r.size < 1 || r.size > 1000)) throw new DoclyError('invalid-options', 'The font or text size is not valid.');
    const pdf = await preparePdf(ctx, input, 'modify');
    noteProtection(ctx, pdf);
    const missing = items.find((a) => !Number.isInteger(a.page) || a.page < 1 || a.page > pdf.pageCount);
    if (missing) throw new DoclyError('invalid-range', `Page ${missing.page} does not exist in this document.`);
    const file = await stampPdf(ctx, pdf, async (overlay) => {
      const fonts = new Map<string, PDFFont>();
      for (const name of new Set(runs.map(fontOf))) {
        const same = runs.filter((r) => fontOf(r) === name);
        fonts.set(name, await embedFont(overlay, same.map((r) => r.text), name, FONTS[same[0].font].own));
      }
      const images = new Map<string, PDFImage>();
      for (const a of items) {
        if (a.kind !== 'image' || images.has(a.path)) continue;
        checkCancelled(ctx.signal);
        if (isPngData(a.path)) { images.set(a.path, await overlay.embedPng(a.path)); continue; }
        const source = await loadImage(a.path);
        const picture = source.frame(0).resize(2400, 2400, { fit: 'inside', withoutEnlargement: true }).toColourspace('srgb');
        images.set(a.path, source.hasAlpha ? await overlay.embedPng(await picture.png().toBuffer()) : await overlay.embedJpg(await picture.jpeg({ quality: 92, chromaSubsampling: '4:4:4' }).toBuffer()));
      }
      return (page, index, area) => {
        const here = items.filter((a) => a.page === index + 1);
        const marker = (a: Annotation) => a.kind === 'draw' && a.shape === 'highlighter';
        // Positions count from the top left of the visible page; the overlay covers its trim box.
        const top = area.height + area.y;
        for (const a of [...here.filter(marker), ...here.filter((x) => !marker(x))]) {
          if (a.kind === 'image') page.drawImage(images.get(a.path)!, { x: a.x - area.x, y: top - a.y - a.height, width: a.width, height: a.height });
          else if (a.kind === 'ink') {
            // Drawn at its own size, then scaled on both axes.
            page.pushOperators(pushGraphicsState(), concatTransformationMatrix(a.width / a.size[0], 0, 0, a.height / a.size[1], a.x - area.x, top - a.y));
            page.drawSvgPath(a.path, { x: 0, y: 0, color: parseColor(a.color), borderWidth: 0 });
            page.pushOperators(popGraphicsState());
          } else if (a.kind === 'text') {
            let y = a.y;
            for (const line of a.lines) {
              const baseline = top - y - (heightOf(line) / LINE_HEIGHT) * BASELINE;
              let x = a.x - area.x;
              for (const r of line) {
                const font = fonts.get(fontOf(r))!;
                if (r.text.trim()) page.drawText(r.text, { x, y: baseline, size: r.size, font, color: parseColor(r.color) });
                x += font.widthOfTextAtSize(r.text, r.size);
              }
              y += heightOf(line);
            }
          } else {
            const width = clamp(a.width, 0.1, 200);
            page.pushOperators(pushGraphicsState(), setLineJoin(LineJoinStyle.Round));
            page.drawSvgPath(drawPath(a.shape, a.points, width), { x: -area.x, y: top, borderColor: parseColor(a.color), borderWidth: width, borderLineCap: LineCapStyle.Round, blendMode: marker(a) ? BlendMode.Multiply : undefined });
            page.pushOperators(popGraphicsState());
          }
          const b = areaOf(a, fonts);
          const outside = b.x < area.x || b.y < area.y || b.x + b.width > area.x + area.width || b.y + b.height > area.y + area.height;
          if (outside && area.margin) ctx.note(`Page ${a.page} has a print margin that is meant to be cut off. Anything you placed on that margin does not appear.`);
        }
      };
    }, { pages: items.map((a) => a.page) });
    return { files: [{ file, name: `${ctx.outputName}.pdf` }] };
  },
};
