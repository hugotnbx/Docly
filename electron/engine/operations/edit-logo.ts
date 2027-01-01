import { readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { PDFDocument, PDFName, type PDFRef } from '@cantoo/pdf-lib';
import type { Logo, LogoDetail, LogoItem } from '../../../shared/contracts';
import { fromSvg, isLogo, steps, toSvg } from '../../../shared/logo';
import type { Operation } from '../core/operation';
import { DoclyError } from '../core/errors';
import { drawLogo, drawSvg } from '../tools/draw-logo';
import { loadImage } from '../tools/images';
import { splitLogo } from '../tools/split-logo';

/** The elements of a picture. A file that Docly saved before comes back as it was. */
export async function openLogo(file: string, detail: LogoDetail): Promise<Logo> {
  if (!/\.svg$/i.test(file)) return splitLogo(await loadImage(file), detail);
  const text = await readFile(file, 'utf8'), known = fromSvg(text);
  if (!known && !/<svg[\s>]/i.test(text)) throw new DoclyError('unsupported', 'This file is not an SVG drawing.');
  return known ? { ...known, own: true } : splitLogo(await drawSvg(file), detail);
}

const MAX_PIXELS = 100_000_000;
/** Longest page that a PDF can have, in points. */
const LONGEST = 14_400;
const n = (v: number) => String(+v.toFixed(4)), rgb = (hex: string) => [1, 3, 5].map((i) => n(parseInt(hex.slice(i, i + 2), 16) / 255)).join(' ');
/** One element in the drawing language of PDF. Its shapes stay sharp at every size. */
function outline(i: LogoItem): string {
  return steps(i.d).map(({ c, p }) => (c === 'Z' ? 'h' : `${p.map(([x, y]) => `${n(x)} ${n(y)}`).join(' ')} ${c.toLowerCase()}`)).join('\n');
}
async function asPdf(logo: Logo, title: string): Promise<Uint8Array> {
  const doc = await PDFDocument.create(), k = Math.min(0.75, LONGEST / Math.max(logo.width, logo.height)), page = doc.addPage([logo.width * k, logo.height * k]), { context } = doc;
  doc.setTitle(title);
  const names: Record<'Shading' | 'XObject' | 'ExtGState', Record<string, PDFRef>> = { Shading: {}, XObject: {}, ExtGState: {} }, out = [`${n(k)} 0 0 ${n(-k)} 0 ${n(logo.height * k)} cm`];
  for (const i of logo.items) {
    if (i.hidden) continue;
    const f = i.fill;
    out.push('q', `${i.at.map(n).join(' ')} cm`);
    if (i.opacity < 1) { names.ExtGState[`O${i.id}`] = context.register(context.obj({ Type: 'ExtGState', ca: i.opacity })); out.push(`/O${i.id} gs`); }
    if (f.kind === 'solid') out.push(`${rgb(f.color)} rg`, outline(i), 'f*');
    else out.push(outline(i), 'W* n');
    if (f.kind === 'gradient') {
      const parts = f.stops.slice(1).map((s, j) => ({ FunctionType: 2, Domain: [0, 1], C0: rgb(f.stops[j].color).split(' ').map(Number), C1: rgb(s.color).split(' ').map(Number), N: 1 }));
      const shade = parts.length === 1 ? parts[0] : { FunctionType: 3, Domain: [0, 1], Functions: parts, Bounds: f.stops.slice(1, -1).map((s) => s.at), Encode: parts.flatMap(() => [0, 1]) };
      names.Shading[`G${i.id}`] = context.register(context.obj({ ShadingType: 2, ColorSpace: 'DeviceRGB', Coords: [...f.from, ...f.to], Function: shade, Extend: [true, true] }));
      out.push(`/G${i.id} sh`);
    } else if (f.kind === 'picture') {
      const image = await doc.embedPng(Buffer.from(f.image.slice(f.image.indexOf(',') + 1), 'base64'));
      names.XObject[`P${i.id}`] = image.ref;
      out.push(`${n(f.width)} 0 0 ${n(-f.height)} ${n(f.x)} ${n(f.y + f.height)} cm`, `/P${i.id} Do`);
    }
    out.push('Q');
  }
  page.node.set(PDFName.of('Resources'), context.obj(names));
  page.node.set(PDFName.of('Contents'), context.register(context.flateStream(out.join('\n'))));
  return doc.save();
}

export const editLogo: Operation<'edit-logo'> = {
  id: 'edit-logo', suffix: ' - edited', needsFiles: false,
  async run(ctx, _inputs, { logo, format, width }) {
    if (!isLogo(logo) || !['png', 'svg', 'pdf'].includes(format)) throw new DoclyError('invalid-options', 'This drawing is not valid.');
    if (!logo.items.some((i) => !i.hidden)) throw new DoclyError('empty', 'There is nothing to save.', 'Show at least one element.');
    if (format === 'png' && !(width >= 1 && width * ((width * logo.height) / logo.width) <= MAX_PIXELS)) throw new DoclyError('too-large', 'This picture would be too large.', 'Choose a smaller size.');
    const file = path.join(ctx.workDir, `logo.${format}`);
    await writeFile(file, format === 'svg' ? toSvg(logo) : format === 'pdf' ? await asPdf(logo, ctx.outputName) : await drawLogo(logo, Math.round(width)));
    return { files: [{ file, name: `${ctx.outputName}.${format}` }] };
  },
};
