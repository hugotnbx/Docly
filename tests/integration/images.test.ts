import path from 'node:path';
import sharp from 'sharp';
import { beforeAll, describe, expect, it } from 'vitest';
import type { ImagesToPdfOptions, PdfToImagesOptions } from '../../shared/contracts';
import { COLORS, expectColor, expectError, fixture, imagePixel, inspect, makePdf, pixel, run, workspace } from '../helpers';

const ws = workspace();
const O: ImagesToPdfOptions = { pageSize: 'fit', orientation: 'auto', fit: 'contain', marginMm: 0, quality: 85, perPage: 1, gifFrames: 'first' };
const RED = [220, 30, 30], GREEN = [30, 180, 60], BLUE = [30, 60, 220], YELLOW = [240, 210, 40];

describe('images to PDF', () => {
  it.each(['quad.jpg', 'quad.png', 'quad.webp', 'quad.bmp', 'quad.heic'])('%s keeps its colours and orientation', async (name) => {
    const r = await run('images-to-pdf', [fixture(name)], O, ws.out);
    const f = r.outputs[0].path;
    const [page] = await inspect(f);
    expect(page.width / page.height).toBeCloseTo(1.6, 1);
    const t = 40;
    expectColor(await pixel(f, 0, 0.25, 0.25), RED, t); expectColor(await pixel(f, 0, 0.75, 0.25), GREEN, t);
    expectColor(await pixel(f, 0, 0.25, 0.75), BLUE, t); expectColor(await pixel(f, 0, 0.75, 0.75), YELLOW, t);
  });
  it('converts CMYK photos to matching RGB hues', async () => {
    // Conversion is colour-managed, so exact values differ from the RGB original; the hue must not.
    const f = (await run('images-to-pdf', [fixture('cmyk.jpg')], O, ws.out)).outputs[0].path;
    const top = async (x: number, y: number) => { const c = await pixel(f, 0, x, y); return c.indexOf(Math.max(...c)); };
    expect([await top(0.25, 0.25), await top(0.75, 0.25), await top(0.25, 0.75)]).toEqual([0, 1, 2]);
    const [r, g, b] = await pixel(f, 0, 0.75, 0.75); expect(Math.min(r, g)).toBeGreaterThan(b + 80);
  });
  it('applies EXIF rotation', async () => {
    const f = (await run('images-to-pdf', [fixture('rotated-exif.jpg')], O, ws.out)).outputs[0].path;
    const [page] = await inspect(f);
    expect(page.height).toBeGreaterThan(page.width);
    expectColor(await pixel(f, 0, 0.25, 0.25), BLUE); expectColor(await pixel(f, 0, 0.75, 0.25), RED);
  });
  it('puts transparency on white, for lossy and lossless', async () => {
    for (const quality of [80, 100]) expectColor(await pixel((await run('images-to-pdf', [fixture('alpha.png')], { ...O, quality }, ws.out)).outputs[0].path, 0, 0.02, 0.02), [255, 255, 255], 3);
  });
  it('combines images in order on A4 with automatic orientation', async () => {
    const f = (await run('images-to-pdf', [fixture('quad.jpg'), fixture('portrait.jpg')], { ...O, pageSize: 'a4', marginMm: 10 }, ws.out)).outputs[0].path;
    const pages = await inspect(f);
    expect(pages.map((p) => p.width > p.height)).toEqual([true, false]);
    expectColor(await pixel(f, 0, 0.01, 0.01), [255, 255, 255], 3);
  });
  it('fills the page in cover mode', async () => {
    const f = (await run('images-to-pdf', [fixture('quad.jpg')], { ...O, pageSize: 'a4', orientation: 'portrait', fit: 'cover' }, ws.out)).outputs[0].path;
    expectColor(await pixel(f, 0, 0.05, 0.02), RED); expectColor(await pixel(f, 0, 0.95, 0.98), YELLOW);
  });
  it('places four images on one page', async () => {
    const f = (await run('images-to-pdf', Array(5).fill(fixture('quad.jpg')), { ...O, pageSize: 'a4', orientation: 'portrait', perPage: 4 }, ws.out)).outputs[0].path;
    expect(await inspect(f)).toHaveLength(2);
    expectColor(await pixel(f, 0, 0.6, 0.2), RED);
  });
  it('GIF: first frame or all; TIFF: every page', async () => {
    const one = await run('images-to-pdf', [fixture('animated.gif')], O, ws.out);
    expect(await inspect(one.outputs[0].path)).toHaveLength(1); expect(one.notes.join()).toContain('animated');
    const all = (await run('images-to-pdf', [fixture('animated.gif')], { ...O, gifFrames: 'all' }, ws.out)).outputs[0].path;
    expect(await inspect(all)).toHaveLength(3); expectColor(await pixel(all, 2, 0.5, 0.5), [0, 0, 255]);
    const tiff = (await run('images-to-pdf', [fixture('multipage.tiff')], O, ws.out)).outputs[0].path;
    expect(await inspect(tiff)).toHaveLength(3); expectColor(await pixel(tiff, 1, 0.5, 0.5), [0, 255, 0]);
  });
  it('handles many images in chunks', async () => {
    const f = (await run('images-to-pdf', Array.from({ length: 45 }, (_, i) => fixture(i % 2 ? 'quad.png' : 'portrait.jpg')), O, ws.out)).outputs[0].path;
    const pages = await inspect(f);
    expect(pages).toHaveLength(45); expect(pages.map((p) => p.width > p.height).slice(18, 23)).toEqual([false, true, false, true, false]);
  });
  it('rejects damaged and unsupported images', async () => {
    await expectError(run('images-to-pdf', [fixture('fake.jpg')], O, ws.out), 'corrupted');
    await expectError(run('images-to-pdf', [fixture('fake.docx')], O, ws.out), 'unsupported');
    const e = await expectError(run('images-to-pdf', [fixture('quad.jpg'), fixture('fake.jpg')], O, ws.out), 'corrupted');
    expect(e.message).toContain('fake.jpg');
  });
});

describe('PDF to images', () => {
  const I: PdfToImagesOptions = { format: 'jpg', dpi: 144, quality: 90, pages: '', combine: false };
  let pdf: string;
  beforeAll(async () => { pdf = await makePdf(path.join(ws.dir, 'doc.pdf'), 'D', 4); });
  it.each(['jpg', 'png', 'webp', 'tiff'] as const)('%s: size, resolution and content', async (format) => {
    const r = await run('pdf-to-images', [pdf], { ...I, format }, ws.out);
    expect(r.outputs).toHaveLength(4);
    const meta = await sharp(r.outputs[2].path).metadata();
    expect([meta.width, meta.height]).toEqual([800, 1200]);
    if (format !== 'webp') expect(Math.round(meta.density!)).toBe(144);
    expectColor(await imagePixel(r.outputs[2].path, 0.05, 0.03), COLORS[2].map((c) => c * 255));
    expectColor(await imagePixel(r.outputs[2].path, 0.9, 0.9), [255, 255, 255], 3);
  });
  it('exports only the selected pages', async () => {
    const r = await run('pdf-to-images', [pdf], { ...I, pages: '2,4' }, ws.out);
    expect(r.outputs.map((o) => path.basename(o.path))).toEqual(['doc - 2.jpg', 'doc - 4.jpg']);
    expectColor(await imagePixel(r.outputs[1].path, 0.05, 0.03), COLORS[3].map((c) => c * 255));
  });
  it('combines pages into one TIFF', async () => {
    const r = await run('pdf-to-images', [pdf], { ...I, format: 'tiff', combine: true }, ws.out);
    expect(r.outputs).toHaveLength(1); expect((await sharp(r.outputs[0].path).metadata()).pages).toBe(4);
    expectColor(await imagePixel(r.outputs[0].path, 0.05, 0.03, 1), COLORS[1].map((c) => c * 255));
  });
  it('rejects impossible resolutions', () => expectError(run('pdf-to-images', [pdf], { ...I, dpi: 5000 }, ws.out), 'invalid-options'));
});
