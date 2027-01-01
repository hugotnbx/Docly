import path from 'node:path';
import { existsSync, readFileSync } from 'node:fs';
import { expect, test } from '@playwright/test';
import sharp from 'sharp';
import { pdfium } from '../../electron/engine/tools/pdfium';
import { scan } from '../scan';
import { fixture, launch, type Harness } from './app';
import { dropFiles, go } from './util';

let h: Harness;
const f = (n: string) => path.join(h.dir, n);
const cards = () => h.page.locator('li.card'), button = (name: string | RegExp) => h.page.getByRole('button', { name, exact: typeof name === 'string' });
/** What a phone would read from the screen. */
const onScreen = async (where = 'aside app-qr-picture') => scan(await h.page.locator(where).screenshot());
test.beforeAll(async () => { h = await launch(); });
test.afterAll(async () => { const { errors } = h; await h.close(); expect(errors).toEqual([]); });

test('qr: make a code for a link, find it again after a restart', async () => {
  const { page } = h; await page.click('nav >> text="More tools"'); await page.click('.tool-card:has-text("QR codes")'); await expect(page.locator('h1')).toHaveText('QR codes');
  await page.click('.none >> text="New QR code"'); await expect(page.getByText('Enter a link.')).toBeVisible(); await expect(button('Add to my codes')).toBeDisabled(); await expect(button('Save as…')).toBeDisabled();
  await page.getByLabel('Link', { exact: true }).click(); await page.keyboard.type('exam'); await expect(page.getByText('This does not look like a complete web address.')).toBeVisible(); await page.keyboard.type('ple.com/menu');
  expect(await onScreen()).toBe('https://example.com/menu');
  await page.getByLabel('Name in your list').click(); await page.keyboard.type('Menu'); await button('Add to my codes').click();
  await expect(cards()).toHaveCount(1); await expect(cards().first()).toContainText('Menu'); await expect(cards().first()).toContainText('example.com/menu'); expect(await onScreen('li.card app-qr-picture')).toBe('https://example.com/menu');
  const raw = readFileSync(f('profile/qr-codes.json'), 'utf8'); expect(Object.keys(JSON.parse(raw))).toEqual(['data']); expect(Buffer.from(JSON.parse(raw).data, 'base64').toString('latin1')).not.toContain('example.com');
  await h.restart(); await go(h, '/qr-code'); await expect(cards()).toHaveCount(1); await expect(cards().first()).toContainText('Menu');
});
test('qr: change, duplicate and delete', async () => {
  const { page } = h; await cards().first().locator('.open').click(); await expect(page.locator('h1')).toHaveText('Edit QR code'); await expect(page.getByText('keep the old content')).toBeVisible(); await expect(button('Save changes')).toBeDisabled();
  await page.getByRole('radio', { name: 'Text' }).click(); await page.getByLabel('Text', { exact: true }).click(); await page.keyboard.type('Closed on Monday'); expect(await onScreen()).toBe('Closed on Monday');
  // What was typed for another kind is still there.
  await page.getByRole('radio', { name: 'Link' }).click(); await expect(page.getByLabel('Link', { exact: true })).toHaveValue('example.com/menu'); await page.getByRole('radio', { name: 'Text' }).click();
  await page.keyboard.press('Control+s'); await expect(cards()).toHaveCount(1); await expect(cards().first()).toContainText('Closed on Monday'); expect(await onScreen('li.card app-qr-picture')).toBe('Closed on Monday');
  await button('Duplicate Menu').click(); await expect(cards()).toHaveCount(2); await expect(cards().nth(1)).toContainText('Menu (copy)');
  await button('Delete Menu').click(); await expect(page.locator('dialog[open]')).toContainText('keep working'); await page.locator('dialog[open]').getByText('Cancel').click(); await expect(cards()).toHaveCount(2);
  await button('Delete Menu').click(); await page.locator('dialog[open]').getByText('Delete', { exact: true }).click(); await expect(cards()).toHaveCount(1); await expect(cards().first()).toContainText('Menu (copy)');
  await h.restart(); await go(h, '/qr-code'); await expect(cards()).toHaveCount(1); await expect(cards().first()).toContainText('Menu (copy)');
});
test('qr: Wi-Fi with a logo and colours, saved as PNG, SVG and PDF', async () => {
  const { page } = h; await page.click('text="New QR code"'); await page.getByRole('radio', { name: 'Wi-Fi' }).click(); await page.getByLabel('Network name').click(); await page.keyboard.type('Café; 5G'); await expect(page.getByText('Enter the password')).toBeVisible();
  await page.getByLabel('Password').click(); await page.keyboard.type('p:ss'); const text = 'WIFI:T:WPA;S:Café\\; 5G;P:p\\:ss;;'; expect(await onScreen()).toBe(text);
  await page.getByLabel('Colour of the code').fill('#dddddd'); await expect(page.locator('.banner.warn')).toContainText('too similar'); await page.getByLabel('Colour of the code').fill('#1a3a9c'); await expect(page.locator('.banner.warn')).toHaveCount(0);
  await dropFiles(page, '.logo', [fixture('quad.heic')]); await expect(page.getByAltText('Logo')).toBeVisible(); expect(await onScreen()).toBe(text);
  for (const [label, file] of [['PNG picture', 'wifi.png'], ['SVG drawing', 'wifi.svg'], ['PDF', 'wifi.pdf']]) {
    await h.saveAs(f(file)); await button('Save as…').click(); await page.locator('dialog[open] button').filter({ hasText: label }).first().click(); await expect(page.locator('.toast').last()).toContainText(`Saved “${file}”`);
  }
  expect(await scan(f('wifi.png'))).toBe(text); expect(await scan(f('wifi.svg'))).toBe(text);
  const d = (await pdfium()).open(f('wifi.pdf')); const r = d.render(0, 700, 700); d.close(); expect(await scan(await sharp(Buffer.from(r.data), { raw: { width: r.width, height: r.height, channels: 4 } }).png().toBuffer())).toBe(text);
  await button('Remove').click(); await expect(page.getByAltText('Logo')).toHaveCount(0); expect(await onScreen()).toBe(text);
});
test('qr: asks before changes are lost', async () => {
  const { page } = h; await page.click('[aria-label="Back"]'); await expect(page.locator('dialog[open] h2')).toHaveText('Leave without saving?'); await button('Keep editing').click(); await expect(page.locator('dialog[open]')).toHaveCount(0); await expect(page.getByLabel('Network name')).toHaveValue('Café; 5G');
  await page.click('nav >> text="Home"'); await page.keyboard.press('Escape'); await expect(page.locator('dialog[open]')).toHaveCount(0); await expect(page.locator('h1')).toHaveText('New QR code');
  await page.click('[aria-label="Back"]'); await button('Discard').click(); await expect(page.locator('h1')).toHaveText('QR codes'); await expect(cards()).toHaveCount(1); expect(existsSync(f('profile/qr-codes.json'))).toBe(true);
  await page.evaluate(() => { location.hash = '#/qr-code/unknown'; }); await expect.poll(() => page.evaluate(() => location.hash)).toBe('#/qr-code'); await expect(page.locator('h1')).toHaveText('QR codes');
});
