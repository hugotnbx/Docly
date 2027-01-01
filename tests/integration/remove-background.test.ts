import path from 'node:path';
import { writeFile } from 'node:fs/promises';
import sharp from 'sharp';
import { beforeAll, describe, expect, it } from 'vitest';
import type { RemoveBackgroundOptions } from '../../shared/contracts';
import { config, configure } from '../../electron/engine/core/config';
import { cutOutPreview } from '../../electron/engine/operations/remove-background';
import { expectColor, expectError, fixture, run, workspace } from '../helpers';
import { standInModel } from '../stand-in-model';

const ws = workspace(), photo = path.join(ws.dir, 'photo.png'), model = path.join(ws.dir, 'model.onnx');
const SKIN = [250, 225, 200], NIGHT = [2, 6, 12];
const base: RemoveBackgroundOptions = { background: 'none', color: '#ffffff', imagePath: '', format: 'png', crop: false, strokes: [] };
const cut = async (o: Partial<RemoveBackgroundOptions> = {}, file = photo) => (await run('remove-background', [file], { ...base, ...o }, ws.out)).outputs[0].path;
async function view(file: string | Buffer) {
  const { data, info } = await sharp(file).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  return { ...info, data, at: (x: number, y: number) => { const i = (Math.round(y) * info.width + Math.round(x)) * 4; return [...data.subarray(i, i + 4)]; } };
}
/** A light disc in the dark: 900 x 600, middle at 400, 300, radius 150, with a soft edge like a real photo. */
beforeAll(async () => {
  await writeFile(model, standInModel()); configure({ ...config(), modelFile: model });
  await sharp(Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="900" height="600"><defs><filter id="f"><feGaussianBlur stdDeviation="2"/></filter></defs><rect width="900" height="600" fill="rgb(${NIGHT})"/><circle cx="400" cy="300" r="150" fill="rgb(${SKIN})" filter="url(#f)"/></svg>`)).png().toFile(photo);
});

describe('removing the background', () => {
  // First, because a model that works stays loaded.
  it('says when the model is missing or damaged, and works as soon as it is there', async () => {
    const bad = path.join(ws.dir, 'bad.onnx'); await writeFile(bad, 'not a model');
    configure({ ...config(), modelFile: path.join(ws.dir, 'missing.onnx') }); expect((await expectError(cut(), 'not-found')).message).toContain('AI model');
    configure({ ...config(), modelFile: bad }); expect((await expectError(cut(), 'conversion')).message).toContain('AI model');
    configure({ ...config(), modelFile: model }); await cut();
  });
  it('keeps the subject in its own colours and makes the rest transparent', async () => {
    const file = await cut(), v = await view(file);
    expect(path.basename(file)).toMatch(/^photo - no background( \(\d+\))?\.png$/); expect([v.width, v.height]).toEqual([900, 600]);
    for (const [x, y] of [[5, 5], [895, 595], [200, 300], [400, 100]]) expect(v.at(x, y)[3]).toBe(0);
    for (const [x, y] of [[400, 300], [300, 300], [400, 420]]) { expect(v.at(x, y)[3]).toBe(255); expectColor(v.at(x, y).slice(0, 3), SKIN, 2); }
  });
  it('leaves no dark rim from the old background', async () => {
    const v = await view(await cut()); let soft = 0;
    for (let i = 0; i < v.data.length; i += 4) { const a = v.data[i + 3]; if (a < 60 || a === 255) continue; soft++; expectColor([...v.data.subarray(i, i + 3)], SKIN, 45); }
    expect(soft).toBeGreaterThan(500);
  });
  it('the brush removes and brings back, in the order of the strokes', async () => {
    const dot = (erase: boolean, x: number, y: number, px = 60) => ({ erase, size: px / 900, points: [[x / 900, y / 600]] as [number, number][] });
    const v = await view(await cut({ strokes: [dot(true, 400, 300), dot(false, 100, 100), dot(true, 320, 300), dot(false, 320, 300), { erase: true, size: 20 / 900, points: [[350 / 900, 400 / 600], [450 / 900, 400 / 600]] }] }));
    expect(v.at(400, 300)[3]).toBe(0); expect(v.at(425, 300)[3]).toBe(0); expect(v.at(435, 300)[3]).toBe(255); expect(v.at(400, 400)[3]).toBe(0); expect(v.at(400, 415)[3]).toBe(255);
    expect(v.at(100, 100)).toEqual([...NIGHT, 255]); expect(v.at(100, 135)[3]).toBe(0); expect(v.at(320, 300)[3]).toBe(255); expectColor(v.at(320, 300).slice(0, 3), SKIN, 2);
    await expectError(cut({ strokes: [dot(true, 400, 300, 2000)] }), 'invalid-options');
  });
  it('puts a colour or a picture behind the subject, in every format', async () => {
    for (const format of ['png', 'webp', 'jpg'] as const) {
      const file = await cut({ background: 'color', color: '#00c040', format }), v = await view(file); expect(path.extname(file)).toBe(`.${format}`);
      expectColor(v.at(10, 10).slice(0, 3), [0, 192, 64], 6); expectColor(v.at(400, 300).slice(0, 3), SKIN, 6); expect(v.at(10, 10)[3]).toBe(255);
    }
    const v = await view(await cut({ background: 'image', imagePath: fixture('quad.png') })), q = await view(fixture('quad.png')); expect([v.width, v.height]).toEqual([900, 600]);
    expectColor(v.at(20, 20).slice(0, 3), q.at(q.width * 0.1, q.height * 0.25).slice(0, 3)); expectColor(v.at(880, 580).slice(0, 3), q.at(q.width * 0.9, q.height * 0.75).slice(0, 3)); expectColor(v.at(400, 300).slice(0, 3), SKIN, 3);
  });
  it('crops to the subject', async () => { const v = await view(await cut({ crop: true })); for (const n of [v.width, v.height]) { expect(n).toBeGreaterThan(298); expect(n).toBeLessThan(316); } expect(v.at(v.width / 2, v.height / 2)[3]).toBe(255); });
  it.each(['photo.jpg', 'quad.jpg', 'quad.png', 'quad.heic', 'quad.webp', 'quad.bmp', 'animated.gif', 'multipage.tiff', 'cmyk.jpg', 'alpha.png', 'rotated-exif.jpg'])('reads %s, upright and at full size', async (name) => {
    const v = await view(await cut({ format: 'webp' }, fixture(name))), shown = await sharp(await cutOutPreview(fixture(name))).metadata();
    const { autoOrient } = name.endsWith('heic') || name.endsWith('bmp') ? { autoOrient: undefined } : await sharp(fixture(name)).metadata();
    if (autoOrient) expect([v.width, v.height]).toEqual([autoOrient.width, autoOrient.height]);
    expect(Math.abs(shown.width! / shown.height! - v.width / v.height)).toBeLessThan(0.01);
  });
  it('what was transparent stays transparent', async () => { const before = await view(fixture('alpha.png')), after = await view(await cut({}, fixture('alpha.png'))); for (let i = 3; i < before.data.length; i += 4) expect(after.data[i]).toBeLessThanOrEqual(before.data[i] + 1); });
  it('explains what is wrong', async () => {
    const dark = path.join(ws.dir, 'dark.png'); await sharp({ create: { width: 200, height: 100, channels: 3, background: '#101010' } }).png().toFile(dark);
    await expectError(cut({}, dark), 'unsupported'); await expectError(cut({ format: 'jpg' }), 'invalid-options'); await expectError(cut({ background: 'image' }), 'invalid-options'); await expectError(cut({}, fixture('fake.jpg')), 'corrupted');
    const stop = new AbortController(); stop.abort(); await expectError(run('remove-background', [photo], base, ws.out, {}, stop.signal), 'cancelled'); expect(ws.leftovers()).toEqual([]);
  });
});
