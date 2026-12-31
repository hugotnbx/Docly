import path from 'node:path';
import { stat, writeFile } from 'node:fs/promises';
import sharp from 'sharp';
import { beforeAll, describe, expect, it } from 'vitest';
import { PDFDocument } from '@cantoo/pdf-lib';
import type { WatermarkOptions, PageNumbersOptions } from '../../shared/contracts';
import { expectColor, expectError, fixture, inspect, makePdf, pixel, read, run, texts, workspace } from '../helpers';
import { encryptionOf } from '../../electron/engine/tools/qpdf';
import { preview } from '../../electron/engine/preview';

const ws = workspace();
let doc: string, rotated: string, photos: string;
beforeAll(async () => {
  doc = await makePdf(path.join(ws.dir, 'doc.pdf'), 'T', 4);
  rotated = (await run('rotate', [doc], { mode: 'rotate', angle: 90, pages: '' }, ws.dir)).outputs[0].path;
  const d = await PDFDocument.create();
  const jpg = await d.embedJpg(await read(fixture('photo.jpg')));
  const png = await d.embedPng(await sharp(fixture('photo.jpg')).resize(1200).png().toBuffer());
  d.addPage([500, 400]).drawImage(jpg, { x: 50, y: 50, width: 400, height: 300 });
  d.addPage([500, 400]).drawImage(png, { x: 0, y: 0, width: 500, height: 375 });
  photos = path.join(ws.dir, 'photos.pdf'); await writeFile(photos, await d.save());
});

describe('compress', () => {
  it('shrinks more at stronger levels and still looks the same', async () => {
    const sizes: number[] = [];
    for (const level of ['light', 'balanced', 'strong'] as const) {
      const r = await run('compress', [photos], { level }, ws.out);
      sizes.push(r.outputSize); expect(r.outputSize).toBeLessThan(r.inputSize);
      expect(r.outputSize).toBe((await stat(r.outputs[0].path)).size);
      for (const [pg, x, y] of [[0, 0.3, 0.4], [0, 0.7, 0.6], [1, 0.5, 0.5], [1, 0.2, 0.8]]) expectColor(await pixel(r.outputs[0].path, pg, x, y), await pixel(photos, pg, x, y), 25);
    }
    expect(sizes[1]).toBeLessThan(sizes[0]); expect(sizes[2]).toBeLessThan(sizes[1]); expect(sizes[2]).toBeLessThan((await stat(photos)).size * 0.2);
  });
  it('does not write a bigger file', async () => {
    const small = (await run('compress', [photos], { level: 'strong' }, ws.out)).outputs[0].path;
    const again = await run('compress', [small], { level: 'light' }, ws.out);
    expect(again.outputs).toEqual([]); expect(again.notes.join()).toContain('already');
  });
  it('keeps text', async () => {
    const r = await run('compress', [doc], { level: 'balanced' }, ws.out);
    if (r.outputs.length) expect(await texts(r.outputs[0].path)).toEqual(['T-1', 'T-2', 'T-3', 'T-4']);
  });
});

const W: WatermarkOptions = { type: 'text', text: 'DRAFT é', imagePath: '', color: '#ff0000', opacity: 1, angle: 0, scale: 60, position: 'center', behind: false, pages: '' };
describe('watermark', () => {
  const redIn = async (file: string, page: number) => {
    const { pdfium } = await import('../../electron/engine/tools/pdfium');
    const d = (await pdfium()).open(file);
    try {
      const s = d.pageSize(page); const r = d.render(page, s.width, s.height); let n = 0, sx = 0, sy = 0, x0 = 1e9, x1 = 0, y0 = 1e9, y1 = 0;
      for (let y = 0; y < r.height; y++) for (let x = 0; x < r.width; x++) { const i = (y * r.width + x) * 4; if (r.data[i] > 245 && r.data[i + 1] < 12 && r.data[i + 2] < 12) { n++; sx += x; sy += y; x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y); } }
      return { n, cx: sx / n / r.width, cy: sy / n / r.height, w: (x1 - x0) / r.width, h: (y1 - y0) / r.height };
    } finally { d.close(); }
  };
  it('is centred, sized and limited to the chosen pages', async () => {
    const f = (await run('watermark', [doc], { ...W, pages: '1,3' }, ws.out)).outputs[0].path;
    const m = await redIn(f, 0); expect(m.cx).toBeCloseTo(0.5, 1); expect(m.cy).toBeCloseTo(0.5, 1); expect(m.w).toBeCloseTo(0.6, 1);
    expect((await redIn(f, 1)).n).toBe(0);
    const t = await texts(f); expect(t[0]).toContain('DRAFT é'); expect(t[0]).toContain('T-1'); expect(t[1]).toBe('T-2');
  });
  it('stays horizontal and centred on rotated pages', async () => {
    const m = await redIn((await run('watermark', [rotated], W, ws.out)).outputs[0].path, 0);
    expect(m.cx).toBeCloseTo(0.5, 1); expect(m.cy).toBeCloseTo(0.5, 1); expect(m.w).toBeGreaterThan(0.5); expect(m.h).toBeLessThan(0.25);
  });
  it('rotates around its centre', async () => {
    const m = await redIn((await run('watermark', [doc], { ...W, angle: 45 }, ws.out)).outputs[0].path, 0);
    expect(m.cx).toBeCloseTo(0.5, 1); expect(m.cy).toBeCloseTo(0.5, 1);
  });
  it('image watermark, tiles and layering', async () => {
    const f = (await run('watermark', [doc], { ...W, type: 'image', imagePath: fixture('quad.png'), scale: 50 }, ws.out)).outputs[0].path;
    expectColor(await pixel(f, 0, 0.35, 0.46), [220, 30, 30]);
    const tiled = await redIn((await run('watermark', [doc], { ...W, position: 'tile', scale: 20, angle: 30 }, ws.out)).outputs[0].path, 0); expect(tiled.w).toBeGreaterThan(0.85); expect(tiled.h).toBeGreaterThan(0.85);
    await run('watermark', [doc], { ...W, behind: true }, ws.out);
  });
  it('refuses missing text and unsupported characters', async () => {
    await expectError(run('watermark', [doc], { ...W, text: ' ' }, ws.out), 'invalid-options');
    expect((await expectError(run('watermark', [doc], { ...W, text: 'ok 漢' }, ws.out), 'unsupported')).message).toContain('漢');
  });
});

describe('page numbers, headers and footers', () => {
  const N: PageNumbersOptions = { format: 'Page {n} of {total}', position: 'bottom-center', startAt: 1, skipFirst: false, fontSize: 10, marginMm: 10, color: '#000000' };
  it('numbers every page', async () => expect((await texts((await run('page-numbers', [doc], N, ws.out)).outputs[0].path)).map((t) => /Page \d of \d/.exec(t)?.[0])).toEqual(['Page 1 of 4', 'Page 2 of 4', 'Page 3 of 4', 'Page 4 of 4']));
  it('skips the cover and starts elsewhere', async () => expect((await texts((await run('page-numbers', [doc], { ...N, skipFirst: true, startAt: 5, format: 'n{n}/{total}' }, ws.out)).outputs[0].path)).map((t) => /n\d\/\d/.exec(t)?.[0])).toEqual([undefined, 'n5/7', 'n6/7', 'n7/7']));
  it('header and footer tokens', async () => {
    const t = await texts((await run('header-footer', [doc], { header: ['{file}', '', 'Right'], footer: ['', '{page}/{total}', ''], fontSize: 9, marginMm: 10, color: '#333333' }, ws.out)).outputs[0].path);
    expect(t[1]).toContain('doc'); expect(t[1]).toContain('Right'); expect(t[1]).toContain('2/4');
  });
});

describe('metadata', () => {
  it('writes and shows new values', async () => {
    const values = { title: 'Nouveau titre é漢', author: 'Someone', subject: 'Sub', keywords: 'a, b' };
    const f = (await run('metadata', [doc], { values }, ws.out)).outputs[0].path;
    expect((await preview.open(f)).metadata).toMatchObject(values); expect(await texts(f)).toHaveLength(4);
  });
});

describe('passwords', () => {
  const P = { openPassword: 'pâss wörd', ownerPassword: '', allowPrint: true, allowCopy: true, allowEdit: true };
  let locked: string, restricted: string;
  beforeAll(async () => {
    locked = (await run('protect', [doc], P, ws.out)).outputs[0].path;
    restricted = (await run('protect', [doc], { ...P, openPassword: '', ownerPassword: 'boss', allowCopy: false, allowEdit: false }, ws.out)).outputs[0].path;
  });
  it('encrypts with AES-256 and opens only with the password', async () => {
    await expectError(inspect(locked), 'password-required'); await expectError(inspect(locked, 'nope'), 'password-wrong');
    expect(await texts(locked, 'pâss wörd')).toEqual(['T-1', 'T-2', 'T-3', 'T-4']);
    expect((await read(locked)).toString('latin1')).toContain('/AESV3');
  });
  it('unlocks with the right password only', async () => {
    await expectError(run('unlock', [locked], {}, ws.out), 'password-required'); await expectError(run('unlock', [{ path: locked, password: 'x' }], {}, ws.out), 'password-wrong');
    const f = (await run('unlock', [{ path: locked, password: 'pâss wörd' }], {}, ws.out)).outputs[0].path;
    expect(await texts(f)).toHaveLength(4); expect((await encryptionOf(f, undefined)).encrypted).toBe(false);
    await expectError(run('unlock', [doc], {}, ws.out), 'invalid-options');
  });
  it('respects author restrictions until the owner password is given', async () => {
    expect(await texts(restricted)).toHaveLength(4);
    const rot = { mode: 'rotate', angle: 90, pages: '' } as const;
    await expectError(run('rotate', [restricted], rot, ws.out), 'restricted'); await expectError(run('pdf-to-text', [restricted], { pages: '' }, ws.out), 'restricted'); await expectError(run('unlock', [restricted], {}, ws.out), 'restricted');
    const r = await run('rotate', [{ path: restricted, password: 'boss' }], rot, ws.out);
    expect(await inspect(r.outputs[0].path)).toHaveLength(4); expect(r.notes.join()).toContain('not password-protected');
  });
  it('merges a protected file when its password is known', async () => expect(await texts((await run('merge', [doc, { path: locked, password: 'pâss wörd' }], {}, ws.out)).outputs[0].path)).toHaveLength(8));
});

describe('preview', () => {
  it('describes and renders pages', async () => {
    const info = await preview.open(rotated);
    expect(info.pages).toHaveLength(4); expect(info.pages[0]).toEqual({ width: 600, height: 400 }); expect(info.metadata.title).toBe('Title T');
    const m = await sharp(await preview.page(info.docId, 0, 300)).metadata(); expect([m.width, m.height]).toEqual([300, 200]);
    expect((await sharp(await preview.image(fixture('quad.heic'), 100)).metadata()).width).toBe(100);
  });
});
