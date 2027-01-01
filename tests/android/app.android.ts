import path from 'node:path';
import { mkdirSync } from 'node:fs';
import { expect, test } from '@playwright/test';
import sharp from 'sharp';
import { makePdf, pages } from '../e2e/util';
import { scan } from '../scan';
import { APP, Device, adb, press, put, root, shell, top, until, wait } from './device';

// Every run uses names of its own. Nothing on the device is deleted.
const run = Date.now().toString(36), d = new Device(), tmp = path.join(root, 'tests/.tmp/android'), addresses: Record<string, string> = {}, read = '--grant-read-uri-permission';
async function at(x: number, y: number): Promise<[number, number]> { const b = (await d.page.locator('.page').first().boundingBox())!; return [b.x + (x * b.width) / 300, b.y + (y * b.width) / 300]; }
const keyboard = () => /mInputShown=true/.test(shell('dumpsys input_method'));
let known: string[] = [];
/** The one file that Docly saved since the last call. */
function created(): string { const all = d.saved(), fresh = all.filter((f) => !known.includes(f)); known = all; expect(fresh).toHaveLength(1); return fresh[0]; }

test.describe.configure({ mode: 'default' });
test.beforeAll(async () => {
  mkdirSync(tmp, { recursive: true }); adb('install', '-r', path.join(root, 'dist/android/debug.apk'));
  for (const [n, count] of [['A', 2], ['B', 3], ['T', 4]] as const) addresses[n] = await put(await makePdf(path.join(tmp, `${n}-${run}.pdf`), n, count));
  await d.start(); known = d.saved();
  await d.page.evaluate(() => Promise.all([window.docly.setSignatures([]), window.docly.clearRecents()]));
});
test.afterAll(async () => { await d.close(); });
test.afterEach(({}, info) => { if (info.status !== info.expectedStatus) d.picture(`failed-${info.line}`); expect(d.errors.splice(0)).toEqual([]); });

test('files are chosen with the picker of the system, merged, and saved in Download/Docly', async () => {
  await d.go('/tool/merge'); await d.press('.empty');
  await until('the file picker', () => top().includes('documentsui')); await press(`A-${run}.pdf`, true); await press(`B-${run}.pdf`); await press(/^(select|open)$/i);
  await expect(d.page.locator('.files li')).toHaveCount(2); await expect(d.page.locator('.thumb img')).toHaveCount(2);
  await d.press('aside footer .btn'); await expect(d.page.locator('.outcome')).toContainText('created', { timeout: 120_000 });
  expect((await pages(d.pull(created()))).map((p) => p.text).sort()).toEqual(['A1', 'A2', 'B1', 'B2', 'B3']);
  await d.press('.outcome button:has-text("Share")'); await until('the share sheet', () => /intentresolver|Chooser/i.test(top())); shell('input keyevent BACK'); await until('Docly', () => top().startsWith(APP));
});
test('annotate: the keyboard opens, typed text is saved, a finger scrolls and selects words', async () => {
  await d.start(`-a android.intent.action.VIEW -t application/pdf -d ${addresses['T']} ${read}`);
  await expect(d.page.locator('main')).toContainText(`T-${run}.pdf`); await d.press('.chosen button:has-text("Annotate")');
  await d.page.waitForFunction(() => (document.querySelector('.pages .page img') as HTMLImageElement | null)?.naturalWidth);
  d.swipe([200, 600], [200, 350]); await expect.poll(() => d.page.locator('.pages').evaluate((e) => e.scrollTop)).toBeGreaterThan(100); await wait(1200); await d.page.locator('.pages').evaluate((e) => { e.scrollTop = 0; });
  d.hold(await at(85, 200)); await expect(d.page.getByRole('button', { name: 'Copy text' })).toBeVisible();
  await d.press('[aria-label="Text"]'); d.tap(await at(60, 60)); await until('the keyboard', keyboard); await expect(d.page.locator('.text-editor')).toBeFocused();
  shell('input text "Hello%sAndroid"'); await expect(d.page.locator('.text-editor')).toContainText('Hello Android'); shell('input keyevent BACK'); await until('the keyboard to close', () => !keyboard());
  await d.press('button:has-text("Save")'); await expect(d.page.locator('.toast').last()).toContainText('Saved', { timeout: 120_000 });
  expect((await pages(d.pull(created())))[0].text).toContain('Hello Android');
});
test('a tap right after a quick stroke counts, when signing and when drawing', async () => {
  await d.start(`-a android.intent.action.VIEW -t application/pdf -d ${addresses['B']} ${read}`); await expect(d.page.locator('main')).toContainText(`B-${run}.pdf`); await d.press('.chosen button:has-text("Sign")'); await expect(d.page.locator('dialog[open] h2')).toHaveText('New signature'); await wait(500);
  const pad = (await d.page.locator('.pad svg').boundingBox())!, clear = d.page.getByRole('button', { name: 'Clear' });
  for (let i = 0; i < 5; i++) { d.swipe([pad.x + 60, pad.y + 140], [pad.x + 290, pad.y + 70], 60); await d.press('.pad .clear'); await expect(clear, `signature ${i + 1}`).toHaveCount(0, { timeout: 10_000 }); }
  // A name instead, with the screen keyboard.
  const name = d.page.locator('[aria-label="Your name"]'); await d.press('dialog[open] [role="radio"]:has-text("Type")'); await d.press('[aria-label="Your name"]'); await expect(name).toBeFocused(); await until('the keyboard', keyboard);
  shell('input text "Ada%sLovelace"'); await expect(name).toHaveValue('Ada Lovelace'); shell('input keyevent BACK'); await until('the keyboard to close', () => !keyboard()); await expect(d.page.locator('dialog[open]')).toHaveCount(1);
  await d.press('dialog[open] button:has-text("Cancel")'); await expect(d.page.locator('dialog[open]')).toHaveCount(0);
  await d.press('[aria-label="Pen"]'); const line = d.page.locator('.item[data-kind="pen"]');
  for (let i = 0; i < 5; i++) { d.swipe(await at(60, 300), await at(240, 250), 60); await expect(line).toHaveCount(1); await d.press('[aria-label="Undo"]'); await expect(line, `line ${i + 1}`).toHaveCount(0, { timeout: 10_000 }); }
  await d.go('/');
});
test('sign with a finger; the signature is still there after Docly was stopped', async () => {
  // The web view writes to the disk a moment later.
  await wait(2000); await d.close(); shell(`am force-stop ${APP}`);
  await d.start(`-a android.intent.action.VIEW -t application/pdf -d ${addresses['A']} ${read}`);
  await expect(d.page.locator('main')).toContainText(`A-${run}.pdf`); await d.press('.chosen button:has-text("Sign")'); await expect(d.page.locator('dialog[open] h2')).toHaveText('New signature');
  const b = (await d.page.locator('.pad svg').boundingBox())!; d.draw([[60, 150], [100, 50], [140, 160], [190, 70], [240, 140], [300, 90]].map(([x, y]) => [b.x + x, b.y + y] as const));
  await d.press('button:has-text("Use signature")'); await expect(d.page.locator('dialog[open]')).toHaveCount(0); d.tap(await at(150, 100)); await expect(d.page.locator('.item[data-kind="ink"]')).toHaveCount(1);
  await d.press('button:has-text("Save")'); await expect(d.page.locator('.toast').last()).toContainText('Saved', { timeout: 120_000 }); created();
  await wait(2000); await d.close(); shell(`am force-stop ${APP}`); await d.start(); expect(await d.page.evaluate(() => window.docly.getSignatures())).toHaveLength(1); await expect(d.page.locator('.recent').first()).toBeVisible();
});
test('a file shared from the Files app opens in Docly, and one that cannot be read is explained', async () => {
  const name = d.saved().find((f) => !f.includes('/'))!; await d.go('/'); expect(await d.page.evaluate(() => window.DoclyNative.openFolder(''))).toBe(true); await until('the Files app', () => top().includes('documentsui'));
  await press(name, true); await press('Share'); await press('Docly'); await until('Docly', () => top().startsWith(APP)); await expect(d.page.locator('main')).toContainText(name);
  // Without the permission that a real share brings along.
  await d.start(`-a android.intent.action.SEND -t application/pdf --eu android.intent.extra.STREAM ${addresses['B']}`); await expect(d.page.locator('.toast').last()).toContainText('could not be opened');
  // The page also reports the refused address, unless that happened before this test could listen.
  for (const e of d.errors.splice(0)) expect(e).toContain('404');
});
test('the back button goes back step by step, and leaving Docly keeps the page', async () => {
  await d.go('/settings'); shell('input keyevent BACK'); await expect(d.page).not.toHaveURL(/settings/);
  await d.go('/'); shell('input keyevent BACK'); await until('another app', () => !!top() && !top().startsWith(APP)); await d.start(); await expect(d.page.locator('.recent').first()).toBeVisible();
});
test('a QR code is typed, saved as a picture, and still there after Docly was stopped', async () => {
  known = d.saved(); await d.go('/qr-code/new'); await d.press('#qr-url'); await until('the keyboard', keyboard); shell(`input text "example.com/${run}"`); shell('input keyevent BACK'); await until('the keyboard to close', () => !keyboard());
  await expect.poll(async () => scan(await d.page.locator('aside app-qr-picture').screenshot())).toBe(`https://example.com/${run}`);
  await d.press('button:has-text("Save as")'); await d.press('dialog[open] button:has-text("PNG picture")'); await expect(d.page.locator('.toast').last()).toContainText('Saved'); expect(await scan(d.pull(created()))).toBe(`https://example.com/${run}`);
  await d.press('button:has-text("Add to my codes")'); const card = () => d.page.locator('li.card').filter({ hasText: run }); await expect(card()).toHaveCount(1);
  await wait(2000); await d.close(); shell(`am force-stop ${APP}`); await d.start(); await d.go('/qr-code'); await expect(card()).toHaveCount(1); d.picture('qr-list'); await d.go('/qr-code/new'); d.picture('qr-editor');
});
test('a logo is separated, an element is moved with a finger, and the result is saved', async () => {
  known = d.saved(); const file = path.join(tmp, `sign-${run}.png`); await sharp(Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="600" height="400"><rect width="600" height="400" fill="#ffffff"/><circle cx="150" cy="200" r="110" fill="#1d4ed8"/><rect x="330" y="120" width="120" height="100" fill="#dc2626"/></svg>')).png().toFile(file);
  await d.start(`-a android.intent.action.VIEW -t image/png -d ${await put(file)} ${read}`); await d.press('.chosen button:has-text("Edit logo")'); await expect(d.page.locator('.sheet .item')).toHaveCount(3);
  const spot = async (x: number, y: number): Promise<[number, number]> => { const b = (await d.page.locator('.sheet').boundingBox())!; return [b.x + (x * b.width) / 600, b.y + (y * b.height) / 400]; };
  d.swipe(await spot(390, 170), await spot(390, 320)); await expect(d.page.locator('.edit h2')).toHaveText('Shape 2'); await expect(d.page.getByRole('button', { name: 'Undo', exact: true })).toBeEnabled(); d.picture('logo');
  await d.press('button:has-text("Save")'); await d.press('dialog[open] .primary'); await expect(d.page.locator('.toast').last()).toContainText('Saved');
  const { data, info } = await sharp(d.pull(created())).removeAlpha().raw().toBuffer({ resolveWithObject: true }), px = (x: number, y: number) => [...data.subarray((y * info.width + x) * info.channels).subarray(0, 3)]; expect(px(390, 140)).toEqual([255, 255, 255]); expect(px(390, 310)).toEqual([220, 38, 38]);
});
test('light and dark, rotation, and a page that crashes', async () => {
  shell('cmd uimode night yes'); await expect(d.page.locator('html')).toHaveAttribute('data-theme', 'dark'); shell('cmd uimode night no'); await expect(d.page.locator('html')).toHaveAttribute('data-theme', 'light');
  await d.go('/settings'); shell('settings put system accelerometer_rotation 0; settings put system user_rotation 1'); await expect.poll(() => d.page.evaluate(() => innerWidth > innerHeight)).toBe(true); expect(await d.page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0); await expect(d.page).toHaveURL(/settings/);
  shell('settings put system user_rotation 0'); await expect.poll(() => d.page.evaluate(() => innerWidth < innerHeight)).toBe(true);
  const cdp = await d.page.context().newCDPSession(d.page); void cdp.send('Page.crash').catch(() => {}); await wait(2500); await d.connect(); await expect(d.page.locator('h1').first()).toBeVisible(); expect(top()).toContain(APP);
});
