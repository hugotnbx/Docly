import { readFileSync } from 'node:fs';
import path from 'node:path';
import { expect, test } from '@playwright/test';
import sharp from 'sharp';
import { launch, type Harness } from './app';
import { dropFiles } from './util';

const SIGN = `<rect width="600" height="400" fill="#ffffff"/><circle cx="150" cy="200" r="110" fill="#1d4ed8"/><path d="M100 250L150 120L200 250Z" fill="#fbbf24"/><rect x="330" y="120" width="60" height="100" fill="#dc2626"/><rect x="420" y="120" width="60" height="100" fill="#dc2626"/><circle cx="500" cy="320" r="40" fill="#16a34a"/>`;
type Rgb = [number, number, number];
const WHITE: Rgb = [255, 255, 255], BLUE: Rgb = [29, 78, 216], YELLOW: Rgb = [251, 191, 36], RED: Rgb = [220, 38, 38], GREEN: Rgb = [22, 163, 74];
test.describe.configure({ mode: 'serial' });
let h: Harness;
const f = (n: string) => path.join(h.dir, n), button = (name: string | RegExp) => h.page.getByRole('button', { name, exact: true }), toast = () => h.page.locator('.toast').last(), rows = () => h.page.locator('.row:not(.group)'), count = () => h.page.locator('.sheet .item'), sheet = () => h.page.locator('.sheet'), dialog = () => h.page.locator('dialog[open]');
test.beforeAll(async () => { h = await launch(); await sharp(Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="600" height="400">${SIGN}</svg>`)).png().toFile(f('sign.png')); });
test.afterAll(async () => { const { errors } = h; await h.close(); expect(errors).toEqual([]); });

/** A place in the drawing, on screen. */
async function spot(x: number, y: number): Promise<[number, number]> { const b = (await sheet().boundingBox())!; return [b.x + (x / 600) * b.width, b.y + (y / 400) * b.height]; }
async function seen(x: number, y: number): Promise<number[]> { const [cx, cy] = await spot(x, y), { data } = await sharp(await h.page.screenshot({ clip: { x: Math.round(cx), y: Math.round(cy), width: 1, height: 1 } })).removeAlpha().raw().toBuffer({ resolveWithObject: true }); return [...data]; }
const shows = (x: number, y: number, c: Rgb) => expect.poll(async () => { const s = await seen(x, y); return c.every((v, i) => Math.abs(v - s[i]) < 8) ? 'as expected' : s.join(); }, { message: `colour at ${x}, ${y}` }).toBe('as expected');
const click = async (x: number, y: number, add = false) => { if (add) await h.page.keyboard.down('Control'); await h.page.mouse.click(...(await spot(x, y))); if (add) await h.page.keyboard.up('Control'); };
/** The pointer is set down and lifted with the wanted end position, also when the real mouse interferes. */
async function drag(from: [number, number], to: [number, number]): Promise<void> { const { mouse } = h.page; await mouse.move(...from); await mouse.down(); await mouse.move(...to, { steps: 8 }); await mouse.up(); }
async function pixel(file: string, x: number, y: number): Promise<number[]> { const { data, info } = await sharp(file).ensureAlpha().raw().toBuffer({ resolveWithObject: true }), i = (y * info.width + x) * 4; return [...data.subarray(i, i + 4)]; }
const near = (a: number[], b: number[]) => b.forEach((v, i) => expect(Math.abs(v - a[i]), `${a} instead of ${b}`).toBeLessThan(6));

test('edit logo: the elements are found, and each one can be recoloured, hidden and deleted', async () => {
  const { page } = h; await page.click('nav >> text="More tools"'); await page.click('.tool-card:has-text("Edit logo")'); await expect(page.locator('.empty')).toBeVisible(); await dropFiles(page, '.empty', [f('sign.png')]);
  await expect(rows()).toHaveCount(6); await expect(count()).toHaveCount(6); await expect(page.getByText('Background', { exact: true })).toBeVisible(); await shows(150, 180, YELLOW); await shows(60, 200, BLUE);
  // One colour everywhere: both red bars.
  await page.getByLabel('Change #dc2626').fill('#8b5cf6'); await shows(360, 170, [139, 92, 246]); await shows(450, 170, [139, 92, 246]); await button('Undo').click(); await shows(360, 170, RED); await shows(450, 170, RED);
  // Only the chosen element.
  await click(360, 170); await expect(page.locator('.row.on')).toHaveCount(1); await expect(page.locator('.edit h2')).toHaveText('Shape 3'); await page.getByLabel('Code of #dc2626').fill('0a0'); await page.keyboard.press('Enter'); await shows(360, 170, [0, 170, 0]); await shows(450, 170, RED);
  // What was below the triangle shows when it is gone.
  await click(150, 180); await page.keyboard.press('Delete'); await expect(rows()).toHaveCount(5); await shows(150, 180, BLUE); await page.keyboard.press('Control+z'); await shows(150, 180, YELLOW); await page.keyboard.press('Control+y'); await shows(150, 180, BLUE); await page.keyboard.press('Control+z');
  await page.locator('.row', { hasText: 'Shape 5' }).hover(); await button('Hide Shape 5').click(); await shows(500, 320, WHITE); await button('Show Shape 5').click(); await shows(500, 320, GREEN);
  await page.keyboard.press('Control+z'); await page.keyboard.press('Control+z'); await page.keyboard.press('Control+z'); await shows(360, 170, RED); await expect(button('Undo')).toBeDisabled();
});
test('edit logo: move, resize, rotate, order, group and duplicate', async () => {
  const { page } = h; await drag(await spot(500, 320), await spot(400, 320)); await shows(400, 320, GREEN); await shows(500, 320, WHITE); await page.keyboard.press('Control+z'); await shows(500, 320, GREEN);
  // The lower right corner goes out, the upper left one stays.
  await click(500, 320); await expect(page.locator('.edit h2')).toHaveText('Shape 5'); const corner = page.locator('[data-corner=se]'), c = (await corner.boundingBox())!, [x, y] = await spot(540, 360), [x2, y2] = await spot(580, 400); expect(Math.abs(c.x + c.width / 2 - x)).toBeLessThan(2); await drag([x, y], [x2, y2]); await shows(520, 340, GREEN); await shows(555, 340, GREEN); await shows(470, 285, WHITE); await page.keyboard.press('Control+z'); await shows(555, 340, WHITE);
  // A quarter turn with the handle above.
  await click(360, 170); await expect(page.locator('.edit h2')).toHaveText('Shape 3'); const t = (await page.locator('[data-turn]').boundingBox())!, [mx, my] = await spot(360, 170), far = my - (t.y + t.height / 2); await page.keyboard.down('Shift'); await drag([t.x + t.width / 2, t.y + t.height / 2], [mx + far, my]); await page.keyboard.up('Shift'); await shows(400, 170, RED); await shows(340, 130, WHITE); await page.keyboard.press('Control+z'); await shows(340, 130, RED);
  // A frame around both bars, one group, one move.
  await page.keyboard.press('Escape'); await drag(await spot(310, 100), await spot(495, 235)); await expect(page.locator('.row.on')).toHaveCount(2); await button('Group').click(); await expect(page.locator('.row.group')).toHaveCount(1); await page.keyboard.press('Escape'); await click(450, 170); await expect(page.locator('.row.on')).toHaveCount(2); await drag(await spot(450, 170), await spot(450, 270)); await shows(360, 310, RED); await shows(450, 310, RED); await shows(360, 130, WHITE); await page.keyboard.press('Control+z');
  await page.mouse.dblclick(...(await spot(450, 170))); await expect(page.locator('.row.on')).toHaveCount(1); await click(360, 170); await button('Ungroup').click(); await expect(page.locator('.row.group')).toHaveCount(0);
  // Behind the blue disc, but not behind the background.
  await click(150, 180); await button('To the back').click(); await shows(150, 180, BLUE); await expect(rows().nth(4)).toContainText('Shape 2'); await expect(rows().nth(5)).toContainText('Background'); await page.keyboard.press('Control+z'); await shows(150, 180, YELLOW); await button('Duplicate').click(); await expect(rows()).toHaveCount(7); await page.keyboard.press('Delete'); await expect(rows()).toHaveCount(6);
  await click(150, 180); await button('Cut out of the element below').click(); await expect(rows()).toHaveCount(5); await shows(150, 180, WHITE); await click(60, 200); await button('Fill the holes').click(); await expect(rows()).toHaveCount(6); await page.keyboard.press('Control+z'); await page.keyboard.press('Control+z'); await shows(150, 180, YELLOW);
  await page.locator('.row', { hasText: 'Shape 2' }).locator('.pick').dblclick(); await page.getByLabel('Name').fill('Sail'); await page.keyboard.press('Enter'); await expect(page.locator('.row', { hasText: 'Sail' })).toHaveCount(1);
});
test('edit logo: a tiny element can still be moved, as its handles stay beside it', async () => {
  const { page } = h; await page.keyboard.press('Escape'); await click(500, 320); await expect(page.locator('.edit h2')).toHaveText('Shape 5');
  const k = (await sheet().boundingBox())!.width / 600, tiny = 12 / (80 * k), [x, y] = await spot(540, 360), [x2, y2] = await spot(460 + 80 * tiny, 280 + 80 * tiny); await drag([x, y], [x2, y2]); await shows(500, 320, WHITE); const at: [number, number] = [460 + 40 * tiny, 280 + 40 * tiny]; await shows(...at, GREEN);
  await drag(await spot(...at), await spot(540, 320)); await shows(540, 320, GREEN); await page.keyboard.press('Control+z'); await page.keyboard.press('Control+z'); await shows(500, 320, GREEN);
});
test('edit logo: save as PNG, SVG and PDF, and go on with the SVG later', async () => {
  const { page } = h; await page.keyboard.press('Escape'); await expect(page.getByText('Colours in this logo')).toBeVisible(); await page.getByLabel('Change #16a34a').fill('#000000'); await shows(500, 320, [0, 0, 0]);
  await h.saveAs(f('logo.png')); await button('Save as…').click(); await dialog().getByRole('switch', { name: 'Keep the background' }).click(); await dialog().getByRole('button', { name: '2×' }).click(); await expect(dialog()).toContainText('× 800 pixels'); await dialog().getByRole('button', { name: 'Save…' }).click(); await expect(toast()).toContainText('Saved “logo.png”');
  expect((await sharp(f('logo.png')).metadata()).width).toBe(1200); near(await pixel(f('logo.png'), 1000, 640), [0, 0, 0, 255]); near(await pixel(f('logo.png'), 120, 400), [...BLUE, 255]); expect((await pixel(f('logo.png'), 20, 20))[3]).toBe(0);
  // Only one element, without the space around it.
  await click(360, 170); await h.saveAs(f('bar.png')); await button('Save as…').click(); await dialog().getByRole('switch', { name: 'Only the selected elements' }).click(); await dialog().getByRole('switch', { name: 'Cut away empty space' }).click(); await dialog().getByRole('button', { name: 'Save…' }).click(); await expect(toast()).toContainText('Saved “bar.png”'); const m = await sharp(f('bar.png')).metadata(); expect([m.width, m.height].map((v) => Math.round(v! / 10) * 10)).toEqual([60, 100]); near(await pixel(f('bar.png'), 30, 50), [...RED, 255]);
  await page.keyboard.press('Escape'); await h.saveAs(f('logo.svg')); await button('Save as…').click(); await dialog().getByRole('radio', { name: 'SVG' }).click(); await dialog().getByRole('switch', { name: 'Cut away empty space' }).click(); await dialog().getByRole('switch', { name: 'Keep the background' }).click(); await dialog().getByRole('button', { name: 'Save…' }).click(); await expect(toast()).toContainText('Saved “logo.svg”'); expect(readFileSync(f('logo.svg'), 'utf8')).toContain('data-name="Sail"');
  await h.saveAs(f('logo.pdf')); await button('Save as…').click(); await dialog().getByRole('radio', { name: 'PDF' }).click(); await dialog().getByRole('button', { name: 'Save…' }).click(); await expect(toast()).toContainText('Saved “logo.pdf”'); expect(readFileSync(f('logo.pdf')).subarray(0, 5).toString()).toBe('%PDF-');
  await button('Close').click(); await h.pick([f('logo.svg')]); await page.locator('.empty').click(); await expect(rows()).toHaveCount(6); await expect(page.locator('.row', { hasText: 'Sail' })).toHaveCount(1); await shows(500, 320, [0, 0, 0]); await expect(page.getByLabel('Detail')).toHaveCount(0);
});
test('edit logo: another level of detail, and no changes are lost without a question', async () => {
  const { page } = h; await button('Close').click(); await h.pick([f('sign.png')]); await page.locator('.empty').click(); await expect(rows()).toHaveCount(6); await click(360, 170); await page.keyboard.press('Delete'); await page.keyboard.press('Escape');
  await page.getByLabel('Detail').fill('2'); await expect(dialog()).toContainText('Lose your changes?'); await dialog().getByRole('button', { name: 'Keep editing' }).click(); await expect(rows()).toHaveCount(5); await expect(page.getByLabel('Detail')).toHaveValue('3');
  await page.getByLabel('Detail').fill('2'); await dialog().getByRole('button', { name: 'Continue without them' }).click(); await expect(rows()).toHaveCount(6); await expect(page.getByLabel('Detail')).toHaveValue('2');
  await click(360, 170); await page.keyboard.press('ArrowRight'); await button('Close').click(); await dialog().getByRole('button', { name: 'Continue without them' }).click(); await expect(page.locator('.empty')).toBeVisible();
});
