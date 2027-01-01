import { createHash } from 'node:crypto';
import { copyFileSync, existsSync, readdirSync } from 'node:fs';
import { createServer, type IncomingMessage, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import path from 'node:path';
import { expect, test } from '@playwright/test';
import sharp from 'sharp';
import { standInModel } from '../stand-in-model';
import { fixture, launch, type Harness } from './app';
import { dropFiles, go } from './util';

/** A server on this computer plays the part of GitHub, and a tiny model the part of the AI. */
const model = standInModel(300_000), asked: IncomingMessage[] = [];
test.describe.configure({ mode: 'serial' });
let h: Harness, server: Server, how: 'good' | 'slow' | 'wrong' | 'missing' = 'slow';
const f = (n: string) => path.join(h.dir, n), models = () => (existsSync(f('profile/models')) ? readdirSync(f('profile/models')) : []);
const button = (name: string) => h.page.getByRole('button', { name, exact: true }), toast = () => h.page.locator('.toast').last(), canvas = () => h.page.locator('canvas');
const SKIN = [250, 225, 200], NIGHT = [2, 6, 12];
test.beforeAll(async () => {
  server = createServer((q, r) => {
    asked.push(q);
    if (how === 'missing') return void r.writeHead(404).end();
    r.writeHead(200, { 'content-length': model.length });
    if (how === 'slow') r.write(model.subarray(0, 150_000)); else r.end(how === 'wrong' ? Buffer.alloc(model.length) : model);
  });
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
  h = await launch([], { DOCLY_MODEL: JSON.stringify({ url: `http://127.0.0.1:${(server.address() as AddressInfo).port}/model.onnx`, size: model.length, sha256: createHash('sha256').update(model).digest('hex') }) });
  for (const [name, x] of [['one.png', 400], ['two.png', 500]] as const) await sharp(Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="900" height="600"><rect width="900" height="600" fill="rgb(${NIGHT})"/><circle cx="${x}" cy="300" r="150" fill="rgb(${SKIN})"/></svg>`)).png().toFile(f(name));
});
test.afterAll(async () => { const { errors } = h; await h.close(); server.closeAllConnections(); server.close(); expect(errors).toEqual([]); });

/** Colour of the picture on screen, at a place in the photo. */
async function seen(x: number, y: number): Promise<number[]> {
  const { data, info } = await sharp(await canvas().screenshot()).removeAlpha().raw().toBuffer({ resolveWithObject: true }), i = (Math.round((y / 600) * info.height) * info.width + Math.round((x / 900) * info.width)) * 3; return [...data.subarray(i, i + 3)];
}
async function saved(file: string, x: number, y: number): Promise<number[]> { const { data, info } = await sharp(file).ensureAlpha().raw().toBuffer({ resolveWithObject: true }), i = (y * info.width + x) * 4; return [...data.subarray(i, i + 4)]; }
const near = (a: number[], b: number[], by = 8) => b.every((v, i) => Math.abs(v - a[i]) <= by);
async function paint(from: [number, number], to: [number, number]): Promise<void> {
  const b = (await canvas().boundingBox())!, at = ([x, y]: [number, number]): [number, number] => [b.x + (x / 900) * b.width, b.y + (y / 600) * b.height];
  await h.page.mouse.move(...at(from)); await h.page.mouse.down(); await h.page.mouse.move(...at(to), { steps: 8 }); await h.page.mouse.up();
}

test('cut out: the model is only downloaded when asked, can be cancelled, and is checked', async () => {
  const { page } = h; await page.click('nav >> text="More tools"'); await page.click('.tool-card:has-text("Remove background")'); await expect(page.getByText('Your photos never leave this computer.')).toBeVisible(); await page.waitForTimeout(500); expect(asked).toHaveLength(0);
  await button('Download').click(); await expect(page.getByText('Downloading…')).toBeVisible(); await expect.poll(() => models().length).toBe(1); await button('Cancel').click(); await expect(button('Download')).toBeVisible(); await expect.poll(models).toEqual([]);
  how = 'missing'; await button('Download').click(); await expect(page.getByRole('alert')).toContainText('Check your internet connection');
  how = 'wrong'; await button('Try again').click(); await expect(page.getByRole('alert')).toContainText('not the expected one'); expect(models()).toEqual([]);
  how = 'good'; await button('Try again').click(); await expect(page.locator('.empty')).toContainText('Drop photos here'); expect(models()).toEqual(['isnet-general-use.onnx']);
  // Nothing but the request for the file: no cookies, no body, no details about the computer.
  for (const q of asked) { expect([q.method, q.url]).toEqual(['GET', '/model.onnx']); expect(q.headers['user-agent']).toBe('Docly'); expect(q.headers.cookie).toBe(undefined); }
});
test('cut out: remove the background, correct it with the brush and save', async () => {
  const { page } = h, before = asked.length; await dropFiles(page, '.empty', [f('one.png')]); await expect(canvas()).toBeVisible(); await expect.poll(async () => near(await seen(400, 300), SKIN)).toBe(true); expect(near(await seen(60, 60), NIGHT, 40)).toBe(false);
  await button('Erase').click(); await paint([330, 300], [470, 300]); await expect.poll(async () => near(await seen(400, 300), SKIN)).toBe(false); expect(near(await seen(400, 200), SKIN)).toBe(true);
  await page.keyboard.press('Control+z'); await expect.poll(async () => near(await seen(400, 300), SKIN)).toBe(true); await page.keyboard.press('Control+y'); await expect.poll(async () => near(await seen(400, 300), SKIN)).toBe(false);
  await page.keyboard.press('r'); await expect(button('Restore')).toHaveAttribute('aria-pressed', 'true'); await paint([100, 100], [200, 100]); await expect.poll(async () => near(await seen(150, 100), NIGHT)).toBe(true);
  await button('Original').click(); await expect(page.getByAltText('Original photo')).toBeVisible(); await button('Original').click(); await expect(canvas()).toBeVisible(); await page.keyboard.press('Escape');
  await h.saveAs(f('cut.png')); await button('Save as…').click(); await expect(toast()).toContainText('Saved “cut.png”');
  // The file holds exactly what was on screen.
  expect((await sharp(f('cut.png')).metadata()).width).toBe(900); expect((await saved(f('cut.png'), 400, 300))[3]).toBe(0); expect(await saved(f('cut.png'), 400, 200)).toEqual([...SKIN, 255]); expect(await saved(f('cut.png'), 150, 100)).toEqual([...NIGHT, 255]); expect((await saved(f('cut.png'), 60, 400))[3]).toBe(0);
  expect(asked).toHaveLength(before);
});
test('cut out: several photos with a coloured background', async () => {
  const { page } = h; await h.pick([f('two.png')]); await button('Add photos').click(); await expect(page.locator('.thumb')).toHaveCount(2); await expect(page.locator('.title')).toHaveText('two.png'); await expect.poll(async () => canvas().isVisible()).toBe(true);
  await page.getByRole('radio', { name: 'Colour' }).click(); await page.getByLabel('Colour #bfe3ff').click(); await expect.poll(async () => near(await seen(60, 60), [191, 227, 255])).toBe(true); await page.getByRole('radio', { name: 'JPG' }).click();
  await button('Save all 2').click(); await expect(toast()).toContainText('2 photos saved'); for (const n of ['one', 'two']) { const file = f(`${n} - no background.jpg`); expect(near(await saved(file, 60, 400), [191, 227, 255])).toBe(true); } expect(near(await saved(f('two - no background.jpg'), 500, 300), SKIN)).toBe(true);
  // JPG cannot be transparent, so the file type follows.
  await page.getByRole('radio', { name: 'None' }).click(); await expect(page.getByRole('radio', { name: 'JPG' })).toHaveCount(0); await expect(page.getByRole('radio', { name: 'PNG' })).toHaveAttribute('aria-checked', 'true');
  await page.getByRole('radio', { name: 'Picture' }).click(); await expect(button('Save all 2')).toBeDisabled(); await h.pick([fixture('quad.jpg')]); await button('Choose a picture').click(); await expect(button('Save all 2')).toBeEnabled();
});
test('cut out: a photo without a subject is explained, and a strange file is refused', async () => {
  const { page } = h; await sharp({ create: { width: 300, height: 200, channels: 3, background: '#000000' } }).png().toFile(f('dark.png')); copyFileSync(fixture('fake.jpg'), f('fake.jpg'));
  await h.pick([f('dark.png')]); await button('Add photos').click(); await expect(page.getByRole('alert')).toContainText('No clear subject was found'); await button('Remove this photo').click(); await expect(page.locator('.thumb')).toHaveCount(2);
  await h.pick([f('fake.jpg')]); await button('Add photos').click(); await expect(page.getByRole('alert')).toContainText('damaged'); await button('Remove this photo').click(); await expect(canvas()).toBeVisible();
  // The damaged file has no preview to show. That is the only complaint.
  expect(h.errors.every((e) => e.includes('404')), h.errors.join()).toBe(true); h.errors.length = 0;
});
test('cut out: the model stays after a restart, until it is removed in Settings', async () => {
  const { page: old } = h; await go(h, '/'); await old.waitForTimeout(200); await h.restart(); const { page } = h; await go(h, '/remove-background'); await expect(page.locator('.empty')).toBeVisible();
  await go(h, '/settings'); await button('Remove').click(); await expect(toast()).toContainText('freed'); expect(models()).toEqual([]); await expect(page.getByText('Not installed.')).toBeVisible();
  await go(h, '/remove-background'); await expect(button('Download')).toBeVisible();
});
