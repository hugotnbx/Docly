import path from 'node:path';
import { writeFile } from 'node:fs/promises';
import sharp from 'sharp';
import { describe, expect, it } from 'vitest';
import type { Logo, LogoDetail, LogoFormat, LogoItem } from '../../shared/contracts';
import { boxOf, cropped, hasHoles, inside, place, polygon, shift, toSvg } from '../../shared/logo';
import { openLogo } from '../../electron/engine/operations/edit-logo';
import { expectColor, expectError, fixture, imagePixel, inspect, pixel, read, run, workspace } from '../helpers';

const ws = workspace(), W = 600, H = 400;
type Rgb = [number, number, number];
const drawing = (body: string, w = W, h = H) => Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${W} ${H}">${body}</svg>`);
async function picture(name: string, body: string, scale = 1): Promise<string> {
  const file = path.join(ws.dir, name), s = sharp(drawing(body, W * scale, H * scale)); await writeFile(file, name.endsWith('.jpg') ? await s.flatten({ background: '#ffffff' }).jpeg({ quality: 70 }).toBuffer() : await s.png().toBuffer()); return file;
}
const save = async (logo: Logo, format: LogoFormat, width = logo.width, outputName = 'logo') => (await run('edit-logo', [], { logo, format, width }, ws.out, { outputName })).outputs[0].path;
/** The highest element at a place. */
const at = (logo: Logo, x: number, y: number): LogoItem | undefined => [...logo.items].reverse().find((i) => inside(polygon(i.d), place([i.at[0], 0, 0, i.at[3], -i.at[4], -i.at[5]], [x, y])));
const colorAt = (logo: Logo, x: number, y: number): Rgb => { const f = at(logo, x, y)!.fill; if (f.kind !== 'solid') throw new Error(f.kind); return [1, 3, 5].map((k) => parseInt(f.color.slice(k, k + 2), 16)) as Rgb; };

// A blue sign with a yellow triangle and a white dot, a dark ring beside it, two red bars and a thin line.
const SIGN = `<circle cx="150" cy="200" r="120" fill="#1d4ed8"/><path d="M90 250L150 110L210 250Z" fill="#fbbf24"/><circle cx="150" cy="215" r="18" fill="#ffffff"/>
  <circle cx="380" cy="120" r="40" fill="none" stroke="#111827" stroke-width="20"/><rect x="330" y="220" width="60" height="100" fill="#dc2626"/><rect x="420" y="220" width="60" height="100" fill="#dc2626"/><rect x="330" y="350" width="200" height="2" fill="#111827"/>`;
const PAPER = `<rect width="${W}" height="${H}" fill="#ffffff"/>`;

describe('separating a logo into elements', () => {
  it.each([['sharp.png', 1, 4], ['small.png', 0.4, 25], ['noisy.jpg', 1, 22]] as const)('%s: every shape is an element of its own, in the right colour', async (name, scale, close) => {
    const logo = await openLogo(await picture(name, PAPER + SIGN, scale), 3), s = (v: number) => v * scale; expect([logo.width, logo.height]).toEqual([s(W), s(H)]);
    const seen = (x: number, y: number) => at(logo, s(x), s(y))!;
    for (const [x, y, c] of [[20, 20, [255, 255, 255]], [60, 200, [29, 78, 216]], [150, 150, [251, 191, 36]], [150, 215, [255, 255, 255]], [333, 120, [17, 24, 39]], [360, 270, [220, 38, 38]], [450, 270, [220, 38, 38]]] as [number, number, Rgb][]) expectColor(colorAt(logo, s(x), s(y)), c, close);
    expect(new Set([seen(20, 20), seen(60, 200), seen(150, 150), seen(150, 215), seen(333, 120), seen(360, 270), seen(450, 270)]).size).toBe(7);
    // White on the sign is an element. White inside the ring is only the paper behind it.
    expect(seen(150, 215)).not.toBe(logo.items[0]); expect(seen(380, 120)).toBe(logo.items[0]); expect(logo.items[0].name).toBe('Background'); expect(hasHoles(seen(333, 120))).toBe(true);
    const edge = boxOf([seen(360, 270)])!; for (const [k, v] of [['x', 330], ['y', 220], ['width', 60], ['height', 100]] as const) expect(Math.abs(edge[k] - s(v)), k).toBeLessThan(name === 'sharp.png' ? 0.3 : 1.5);
    if (name === 'sharp.png') { expect(logo.items).toHaveLength(8); expect(logo.items.slice(1).map((i) => i.name)).toEqual([1, 2, 3, 4, 5, 6, 7].map((n) => `Shape ${n}`)); expectColor(colorAt(logo, 430, 351), [17, 24, 39], 4); expect(toSvg(logo).length).toBeLessThan(6000); }
  });
  it('the result looks like the original, and what was hidden below an element shows when it is gone', async () => {
    const file = await picture('look.png', PAPER + SIGN), logo = await openLogo(file, 3), png = await save(logo, 'png');
    const [a, b] = await Promise.all([file, png].map(async (f) => sharp(await read(f)).removeAlpha().raw().toBuffer())); expect(a.length).toBe(b.length); let off = 0; for (let i = 0; i < a.length; i++) off += Math.abs(a[i] - b[i]); expect(off / a.length).toBeLessThan(0.4);
    const without = { ...logo, items: logo.items.filter((i) => i !== at(logo, 150, 150)) }, other = await save(without, 'png', W * 2, 'without'); expect((await sharp(await read(other)).metadata()).width).toBe(W * 2); expectColor(await imagePixel(other, 150 / W, 150 / H), [29, 78, 216], 4);
  });
  it('a gradient is one element, and stays a gradient', async () => {
    const logo = await openLogo(await picture('gradient.png', `<defs><linearGradient id="g" x2="1" y2="0"><stop stop-color="#ff0000"/><stop offset="1" stop-color="#0000ff"/></linearGradient></defs><rect x="100" y="100" width="400" height="200" rx="40" fill="url(#g)"/><circle cx="300" cy="200" r="50" fill="#ffffff"/>`), 3);
    expect(logo.items).toHaveLength(2); const { fill } = logo.items[0]; if (fill.kind !== 'gradient') throw new Error(fill.kind);
    expect(Math.abs(fill.to[0] - fill.from[0])).toBeGreaterThan(350); expect(Math.abs(fill.to[1] - fill.from[1])).toBeLessThan(10);
    for (const format of ['png', 'pdf'] as const) { const f = await save(logo, format), look = (x: number) => (format === 'pdf' ? pixel(f, 0, x, 0.5) : imagePixel(f, x, 0.5)); expectColor(await look(0.2), [242, 0, 13], 16); expectColor(await look(0.8), [13, 0, 242], 16); expectColor(await look(0.5), [255, 255, 255], 3); }
  });
  it('see-through parts stay see-through, and shadows keep their softness', async () => {
    const logo = await openLogo(await picture('clear.png', '<rect x="100" y="100" width="150" height="150" fill="#16a34a"/><rect x="350" y="100" width="150" height="150" fill="#16a34a" opacity=".5"/>'), 3);
    expect(logo.items).toHaveLength(2); expect(at(logo, 300, 50)).toBeUndefined(); expect(at(logo, 425, 175)!.opacity).toBeCloseTo(0.5, 1); expect(at(logo, 175, 175)!.opacity).toBe(1);
    const { data, info } = await sharp(await read(await save(logo, 'png'))).ensureAlpha().raw().toBuffer({ resolveWithObject: true }), alpha = (x: number, y: number) => data[(y * info.width + x) * 4 + 3]; expect([alpha(20, 20), alpha(175, 175)]).toEqual([0, 255]); expect(Math.abs(alpha(425, 175) - 128)).toBeLessThan(5);
  });
  it('more detail finds more, and no picture becomes more elements than can be handled', async () => {
    const file = await picture('detail.png', `${PAPER}<rect x="50" y="50" width="200" height="200" fill="#4060a0"/><rect x="100" y="100" width="60" height="60" fill="#4c6cac"/>`), count = async (d: LogoDetail) => (await openLogo(file, d)).items.length; expect(await count(1)).toBe(2); expect(await count(5)).toBe(3);
    const photo = await openLogo(fixture('photo.jpg'), 5); expect(photo.items.length).toBeGreaterThan(0); expect(photo.items.length).toBeLessThanOrEqual(900);
  });
  it('an SVG saved by Docly comes back with its elements', async () => {
    const logo = await openLogo(await picture('again.png', PAPER + SIGN), 3), changed: Logo = { ...logo, items: logo.items.map((i, k) => (k === 1 ? { ...i, name: 'My sign', at: shift(7, 0), group: 2 } : i)) };
    expect(await openLogo(await save(changed, 'svg'), 1)).toEqual({ ...changed, own: true });
  });
  it('the PDF shows the same at its place, and only what is visible', async () => {
    const logo = await openLogo(await picture('pdf.png', PAPER + SIGN), 3), red = at(logo, 360, 270)!, pdf = await save({ ...logo, items: logo.items.map((i) => (i === red ? { ...i, hidden: true as const } : i)) }, 'pdf'), [p] = await inspect(pdf);
    expect([p.width, p.height]).toEqual([450, 300]); expectColor(await pixel(pdf, 0, 60 / W, 0.5), [29, 78, 216], 4); expectColor(await pixel(pdf, 0, 360 / W, 270 / H), [255, 255, 255], 4); expectColor(await pixel(pdf, 0, 450 / W, 270 / H), [220, 38, 38], 4);
    const one = cropped({ ...logo, items: [red] }); expectColor(await imagePixel(await save(one, 'png', 300, 'one'), 0.5, 0.5), [220, 38, 38], 4); expect(Math.abs(one.width - 60)).toBeLessThan(2);
  });
  it('explains what cannot be used', async () => {
    const file = path.join(ws.dir, 'text.svg'); await writeFile(file, 'not a drawing'); await expectError(openLogo(file, 3), 'unsupported'); await expectError(openLogo(fixture('fake.jpg'), 3), 'corrupted');
    const empty = path.join(ws.dir, 'nothing.png'); await writeFile(empty, await sharp(Buffer.alloc(50 * 50 * 4), { raw: { width: 50, height: 50, channels: 4 } }).png().toBuffer()); await expectError(openLogo(empty, 3), 'empty');
    const logo = await openLogo(await picture('x.png', PAPER + SIGN), 3); await expectError(save({ ...logo, items: [] }, 'png'), 'empty'); await expectError(save(logo, 'png', 50_000), 'too-large'); await expectError(save({ ...logo, width: -1 }, 'svg'), 'invalid-options');
  });
});
