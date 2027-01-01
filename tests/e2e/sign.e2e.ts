import path from 'node:path';
import { existsSync, readFileSync } from 'node:fs';
import { expect, test } from '@playwright/test';
import sharp from 'sharp';
import { pdfium } from '../../electron/engine/tools/pdfium';
import { launch, type Harness } from './app';
import { go, makePdf, pages } from './util';

let h: Harness;
const f = (n: string) => path.join(h.dir, n);
const signed = () => h.page.locator('.item[data-kind="ink"]');
test.beforeAll(async () => { h = await launch(); });
test.afterAll(async () => { const { errors } = h; await h.close(); expect(errors).toEqual([]); });

async function at(x: number, y: number): Promise<[number, number]> { const b = (await h.page.locator('.page').first().boundingBox())!; return [b.x + (x * b.width) / 300, b.y + (y * b.width) / 300]; }
async function scribble(): Promise<void> {
  const b = (await h.page.locator('.pad svg').boundingBox())!, { mouse } = h.page;
  await mouse.move(b.x + 80, b.y + 130); await mouse.down(); for (const [x, y] of [[140, 40], [170, 140], [230, 60], [260, 130], [420, 90]]) await mouse.move(b.x + x, b.y + y, { steps: 8 }); await mouse.up();
}
/** Share of dark pixels in a part of the saved page. */
async function dark(file: string, [x, y, w, hgt]: number[]): Promise<number> {
  const d = (await pdfium()).open(file); try { const r = d.render(0, 600, 800); let n = 0; for (let py = y * 2; py < (y + hgt) * 2; py++) for (let px = x * 2; px < (x + w) * 2; px++) if (r.data[(py * r.width + px) * 4] < 110) n++; return n / (w * hgt * 4); } finally { d.close(); }
}

test('sign: draw a signature, place it, move it and save', async () => {
  const { page } = h; await makePdf(f('contract.pdf'), 'C', 2);
  await page.click('nav >> text="Sign"'); await expect(page.locator('h1')).toHaveText('Sign PDF'); await h.pick([f('contract.pdf')]); await page.click('.empty');
  // Without a saved signature, making one is the first step.
  await expect(page.locator('dialog[open] h2')).toHaveText('New signature'); await expect(page.getByRole('button', { name: 'Use signature' })).toBeDisabled();
  await expect(page.getByText('Kept on this device only.')).toBeVisible();
  await scribble(); await page.getByRole('button', { name: 'Clear' }).click(); await expect(page.getByRole('button', { name: 'Use signature' })).toBeDisabled(); await scribble();
  await page.getByRole('button', { name: 'Blue ink' }).click(); await page.getByRole('button', { name: 'Use signature' }).click(); await expect(page.locator('dialog[open]')).toHaveCount(0);
  await page.mouse.click(...(await at(150, 100))); await expect(signed()).toHaveCount(1); await expect(page.locator('.handle')).toHaveCount(4);
  const x = async () => Number(await signed().locator('rect.hit').getAttribute('x')), before = await x();
  await page.mouse.move(...(await at(150, 95))); await page.mouse.down(); await page.mouse.move(...(await at(180, 95)), { steps: 4 }); await page.mouse.up(); await expect.poll(async () => Math.round((await x()) - before)).toBe(30);
  await page.keyboard.press('Control+z'); await expect.poll(x).toBe(before); await page.click('[aria-label="Colour #d13438"]'); await expect(signed().locator('path')).toHaveAttribute('fill', '#d13438'); await page.keyboard.press('Control+z');
  await h.saveAs(f('contract - signed.pdf')); await page.click('text=Save as…'); await expect(page.locator('.toast').last()).toContainText('Saved “contract - signed.pdf”');
  expect(await dark(f('contract - signed.pdf'), [100, 60, 100, 60])).toBeGreaterThan(0.02); expect(await dark(f('contract.pdf'), [100, 60, 100, 60])).toBe(0);
  expect((await pages(f('contract - signed.pdf'))).map((p) => p.text)).toEqual(['C1', 'C2']);
});
test('sign: the signature is kept encrypted, offered again after a restart, and can be deleted', async () => {
  const file = f('profile/signatures.json'); expect(existsSync(file)).toBe(true);
  const saved = JSON.parse(readFileSync(file, 'utf8')); expect(Object.keys(saved)).toEqual(['data']);
  const raw = Buffer.from(saved.data, 'base64').toString('latin1'); expect(raw.length).toBeGreaterThan(100); for (const s of ['"kind"', '#1a3a9c', '"path"']) expect(raw).not.toContain(s);
  await h.restart(); const { page } = h;
  await go(h, '/sign'); await h.pick([f('contract.pdf')]); await page.click('.empty'); await expect(page.locator('.signs .sign')).toHaveCount(1);
  await page.getByRole('menuitem', { name: 'Use signature 1' }).click(); await page.mouse.click(...(await at(100, 100))); await expect(signed()).toHaveCount(1);
  await page.click('[aria-label="Signature"]'); await page.getByRole('button', { name: 'Delete signature 1' }).click(); await expect(page.locator('.signs .sign')).toHaveCount(0); await expect(signed()).toHaveCount(1);
  await page.keyboard.press('Escape'); await expect(page.locator('.signs')).toHaveCount(0);
});
test('sign: type a name, or use a photo, without keeping it', async () => {
  const { page } = h; const use = page.getByRole('button', { name: 'Use signature' });
  await page.click('[aria-label="Signature"]'); await page.getByRole('radio', { name: 'Type' }).click(); 
  // A real click and real keys: filling the field directly would hide a field that cannot be clicked into.
  await page.click('[aria-label="Your name"]'); await page.keyboard.type('Zoé Martin'); await expect(page.locator('[aria-label="Your name"]')).toHaveValue('Zoé Martin');
  await page.getByRole('radio', { name: 'Sacramento' }).click();
  await page.getByRole('switch', { name: /Remember/ }).click(); await use.click(); await expect(page.locator('dialog[open]')).toHaveCount(0); await page.mouse.click(...(await at(200, 200))); await expect(signed()).toHaveCount(2);
  await sharp(Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="900" height="500"><rect width="900" height="500" fill="#ddd8cc"/><path d="M200 300Q300 100 400 300T700 200" fill="none" stroke="#111" stroke-width="10"/></svg>')).jpeg().toFile(f('paper.jpg'));
  await page.click('[aria-label="Signature"]'); await page.getByRole('radio', { name: 'Photo' }).click(); await h.pick([f('paper.jpg')]); await page.click('.photo'); await expect(page.locator('.photo img')).toBeVisible(); await use.click(); await expect(page.locator('dialog[open]')).toHaveCount(0);
  await page.mouse.click(...(await at(200, 260))); await expect(page.locator('.item[data-kind="image"] image')).toHaveAttribute('href', /^data:image\/png/);
  await h.saveAs(f('both.pdf')); await page.click('text=Save as…'); await expect(page.locator('.toast').last()).toContainText('Saved “both.pdf”'); expect(await dark(f('both.pdf'), [150, 235, 100, 40])).toBeGreaterThan(0.005);
  await go(h, '/settings'); await go(h, '/annotate'); await page.click('[aria-label="Signature"]'); await expect(page.locator('dialog[open] h2')).toHaveText('New signature'); await page.keyboard.press('Escape');
});
test('sign: without a system key, the signature is never written and Docly says so', async () => {
  const other = h; h = await launch();
  try {
    await h.app.evaluate(({ safeStorage }) => { safeStorage.isEncryptionAvailable = () => false; });
    const { page } = h; await makePdf(f('contract.pdf'), 'C', 1); await go(h, '/sign'); await h.pick([f('contract.pdf')]); await page.click('.empty');
    await expect(page.getByText('Only until you close Docly')).toBeVisible(); await scribble(); await page.getByRole('button', { name: 'Use signature' }).click(); await page.mouse.click(...(await at(150, 100))); await expect(signed()).toHaveCount(1);
    await page.click('[aria-label="Signature"]'); await expect(page.locator('.signs .sign')).toHaveCount(1); expect(existsSync(f('profile/signatures.json'))).toBe(false);
    await h.restart(); expect(await h.page.evaluate(() => window.docly.getSignatures())).toEqual([]); expect(h.errors).toEqual([]);
  } finally { await h.close(); h = other; }
});
