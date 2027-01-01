import path from 'node:path';
import { readFileSync } from 'node:fs';
import { writeFile } from 'node:fs/promises';
import { expect, test as base } from '@playwright/test';
import sharp from 'sharp';
import { pdfium } from '../../electron/engine/tools/pdfium';
import { makePdf, pages } from '../e2e/util';
import { scan } from '../scan';
import { root } from './browser';
import { phone, type Phone } from './phone';

/** Every test gets a freshly installed app, and fails when the page reports an error it did not expect. */
const test = base.extend<{ p: Phone }>({ p: async ({}, use) => { const p = await phone(); await use(p); const { errors } = p; await p.close(); expect(errors).toEqual([]); } });
const fixture = (n: string) => path.join(root, 'tests/fixtures', n);
const pdf = (p: Phone, name: string, n = 2) => makePdf(path.join(p.dir, `${name}.pdf`), name, n);
const toast = (p: Phone) => p.page.locator('.toast').last();
const open = async (p: Phone, route: string, file: string) => { await p.go(route); await p.pick(() => p.page.click('.empty'), [file]); await expect(p.page.locator('.page, .sheet').first()).toBeVisible(); await p.page.waitForFunction(() => (document.querySelector('.page img, .sheet img') as HTMLImageElement | null)?.naturalWidth); };
async function at(p: Phone, x: number, y: number, width = 300): Promise<[number, number]> { const b = (await p.page.locator('.page').first().boundingBox())!; return [b.x + (x * b.width) / width, b.y + (y * b.width) / width]; }
async function dark(file: string, [x, y, w, h]: number[]): Promise<number> { const d = (await pdfium()).open(file); try { const r = d.render(0, 600, 800); let n = 0; for (let py = y * 2; py < (y + h) * 2; py++) for (let px = x * 2; px < (x + w) * 2; px++) if (r.data[(py * r.width + px) * 4] < 110) n++; return n / (w * h * 4); } finally { d.close(); } }

test('every page fits the screen, and only offers what a phone can do', async ({ p }) => {
  const { page } = p; await expect(page.locator('nav a:visible')).toHaveText(['Home', 'Convert', 'Organize', 'Annotate', 'Sign', 'More']);
  await expect(page.locator('body')).not.toContainText(/Office|Word|computer|Drop/);
  for (const [width, height] of [[360, 640], [412, 860], [860, 412], [800, 1280]]) {
    await p.cdp.send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: true });
    for (const route of ['/', '/category/convert', '/category/organize', '/category/tools', '/tool/merge', '/tool/compress', '/tool/watermark', '/editor', '/annotate', '/sign', '/qr-code', '/qr-code/new', '/edit-logo', '/activity', '/settings']) {
      await p.go(route); const wide = await page.evaluate(() => [document.documentElement, ...document.querySelectorAll('main, .page')].map((e) => e.scrollWidth - e.clientWidth)); expect(Math.max(...wide), `${route} at ${width}×${height}`).toBeLessThanOrEqual(0);
      await expect(page.locator('main'), route).not.toContainText(/this computer|your computer|Drop (?!to add)/);
    }
  }
  await p.go('/tool/office-to-pdf'); await expect(page.locator('main')).not.toContainText('Word');
  // Removing backgrounds is only for computers.
  await p.go('/category/tools'); await expect(page.locator('main')).toContainText('QR codes'); await expect(page.locator('main')).not.toContainText('Remove background'); await p.go('/remove-background'); await expect(page.locator('h1')).toHaveText('Choose files to get started');
});
test('QR codes are made, kept, changed and saved on the phone', async ({ p }) => {
  const { page } = p, tap = async (l: ReturnType<typeof page.locator>) => { await l.scrollIntoViewIfNeeded(); const b = (await l.boundingBox())!; await p.tap([b.x + b.width / 2, b.y + b.height / 2]); }, seen = async (where: string) => scan(await page.locator(where).screenshot());
  await p.go('/qr-code'); await tap(page.getByText('New QR code')); await tap(page.getByLabel('Link', { exact: true })); await page.keyboard.type('example.com/menu'); expect(await seen('aside app-qr-picture')).toBe('https://example.com/menu');
  const logo = page.getByRole('button', { name: 'Add a logo in the middle' }); await p.pick(() => logo.click(), [fixture('quad.jpg')]); await expect(page.getByAltText('Logo')).toBeVisible(); expect(await seen('aside app-qr-picture')).toBe('https://example.com/menu');
  await tap(page.getByText('Add to my codes')); await expect(page.locator('li.card')).toHaveCount(1); await page.reload(); await expect(page.locator('li.card')).toHaveCount(1);
  for (const [label, name] of [['PNG picture', 'example.com_menu.png'], ['SVG drawing', 'example.com_menu.svg'], ['PDF', 'example.com_menu.pdf']]) { await tap(page.getByRole('button', { name: 'Save as…' })); await tap(page.locator('dialog[open] button').filter({ hasText: label }).first()); await expect(toast(p)).toContainText(name); }
  expect(p.saved()).toEqual(['example.com_menu.pdf', 'example.com_menu.png', 'example.com_menu.svg']); for (const n of ['png', 'svg']) expect(await scan(path.join(p.downloads, `example.com_menu.${n}`))).toBe('https://example.com/menu');
  // Going back with unsaved changes asks first; the back button then closes the question.
  await tap(page.locator('li .open')); await tap(page.getByRole('radio', { name: 'Phone' })); await tap(page.getByLabel('Phone number')); await page.keyboard.type('+32 2 123'); await p.back(); await expect(page.locator('dialog[open]')).toContainText('not saved'); await p.back(); await expect(page.locator('dialog[open]')).toHaveCount(0);
  await tap(page.getByText('Save changes')); await expect(page.locator('li.card')).toContainText('+32 2 123'); expect(await seen('li.card app-qr-picture')).toBe('tel:+322123');
  await tap(page.getByRole('button', { name: /^Delete/ })); await tap(page.locator('dialog[open] .primary')); await expect(page.getByText('No QR codes yet')).toBeVisible(); await page.reload(); await expect(page.getByText('No QR codes yet')).toBeVisible();
});
test('a logo is separated, changed with fingers and saved on the phone', async ({ p }) => {
  const { page } = p, sheet = page.locator('.sheet'), rows = page.locator('.row:not(.group)'), png = path.join(p.dir, 'sign.png'), svg = path.join(p.dir, 'other.svg');
  const drawing = (body: string) => `<svg xmlns="http://www.w3.org/2000/svg" width="600" height="400" viewBox="0 0 600 400">${body}<circle cx="150" cy="200" r="110" fill="#1d4ed8"/><rect x="330" y="120" width="120" height="100" fill="#dc2626"/></svg>`;
  await writeFile(png, await sharp(Buffer.from(drawing('<rect width="600" height="400" fill="#ffffff"/>'))).png().toBuffer()); await writeFile(svg, drawing('<!-- made elsewhere -->'));
  const spot = async (x: number, y: number): Promise<[number, number]> => { const b = (await sheet.boundingBox())!; return [b.x + (x / 600) * b.width, b.y + (y / 400) * b.height]; }, tap = async (l: ReturnType<typeof page.locator>) => { await l.scrollIntoViewIfNeeded(); const b = (await l.boundingBox())!; await p.tap([b.x + b.width / 2, b.y + b.height / 2]); };
  const look = async (x: number, y: number) => { const [u, v] = await spot(x, y), { data } = await sharp(await page.screenshot({ clip: { x: Math.round(u), y: Math.round(v), width: 1, height: 1 } })).removeAlpha().raw().toBuffer({ resolveWithObject: true }); return [...data.subarray(0, 3)]; }, shows = (x: number, y: number, c: number[]) => expect.poll(async () => { const s = await look(x, y); return c.every((v, i) => Math.abs(v - s[i]) < 8) ? 'as expected' : s.join(); }).toBe('as expected');
  await p.go('/edit-logo'); await p.pick(() => page.click('.empty'), [png]); await expect(sheet).toBeVisible(); await expect(rows).toHaveCount(3);
  for (const e of await page.locator('.toolbar .btn:visible').all()) { const r = (await e.boundingBox())!; expect(r.x + r.width).toBeLessThanOrEqual(412); }
  // A finger selects, and moves an element.
  await p.tap(await spot(390, 170)); await expect(page.locator('.edit h2')).toHaveText('Shape 2'); await page.getByLabel('Change #dc2626').fill('#16a34a'); await shows(390, 170, [22, 163, 74]); await p.drag(await spot(390, 170), await spot(440, 200), await spot(440, 300)); await shows(440, 330, [22, 163, 74]); await shows(390, 140, [255, 255, 255]);
  await page.screenshot({ path: path.join(root, 'tests/.tmp/logo-phone.png') }); await tap(page.getByRole('radio', { name: 'Layers' })); await expect(rows.first()).toBeVisible(); await tap(page.getByRole('button', { name: 'Hide Background' })); await expect(page.locator('.sheet .item')).toHaveCount(2);
  await tap(page.getByRole('button', { name: 'Save', exact: true })); await tap(page.locator('dialog[open] .primary')); await expect(toast(p)).toContainText('sign - edited.png'); const { data, info } = await sharp(path.join(p.downloads, 'sign - edited.png')).ensureAlpha().raw().toBuffer({ resolveWithObject: true }), px = (x: number, y: number) => [...data.subarray((y * info.width + x) * 4, (y * info.width + x) * 4 + 4)]; expect(info.width).toBe(600); expect(px(10, 10)[3]).toBe(0); expect(px(440, 300)).toEqual([22, 163, 74, 255]);
  await tap(page.getByRole('button', { name: 'Save', exact: true })); await tap(page.getByRole('radio', { name: 'SVG' })); await tap(page.locator('dialog[open] .primary')); await expect(toast(p)).toContainText('sign - edited.svg');
  // Its own file comes back with its elements. One of another program is separated.
  await tap(page.getByRole('button', { name: 'Close', exact: true })); await p.pick(() => page.click('.empty'), [path.join(p.downloads, 'sign - edited.svg')]); await expect(page.locator('.title')).toContainText('3 elements'); await expect(page.locator('.sheet .item')).toHaveCount(2);
  await tap(page.getByRole('button', { name: 'Close', exact: true })); await p.pick(() => page.click('.empty'), [svg]); await expect(page.locator('.title')).toContainText('2 elements'); await shows(150, 200, [29, 78, 216]);
});
test('sideways, a phone keeps its own layout, and signatures can still be drawn and saved', async ({ p }) => {
  const { page } = p; await p.cdp.send('Emulation.setDeviceMetricsOverride', { width: 820, height: 390, deviceScaleFactor: 2, mobile: true });
  await expect(page.locator('nav a:visible')).toHaveCount(6); await open(p, '/sign', await pdf(p, 'L')); const b = (await page.locator('.pad svg').boundingBox())!; expect(b.y + b.height).toBeLessThan(390);
  await p.drag([b.x + 60, b.y + 100], [b.x + 120, b.y + 30], [b.x + 200, b.y + 120]); const use = page.getByRole('button', { name: 'Use signature' }); await use.click(); await expect(page.locator('dialog[open]')).toHaveCount(0);
  for (const e of await page.locator('.toolbar .btn:visible, .toolbar .swatch:visible').all()) { const r = (await e.boundingBox())!; expect(r.x + r.width).toBeLessThanOrEqual(820); }
  await page.screenshot({ path: path.join(root, 'tests/.tmp/sideways.png') });
});
test('a name can be typed as a signature after tapping its field', async ({ p }) => {
  const { page } = p; await open(p, '/sign', await pdf(p, 'N')); const name = page.locator('[aria-label="Your name"]'), tap = async (l: typeof name) => { const b = (await l.boundingBox())!; await p.tap([b.x + b.width / 2, b.y + b.height / 2]); };
  await tap(page.getByRole('radio', { name: 'Type' }));
  await tap(name); await expect(name).toBeFocused(); await page.keyboard.type('Zoé Martin'); await expect(name).toHaveValue('Zoé Martin');
  await tap(page.getByRole('button', { name: 'Use signature' })); await expect(page.locator('dialog[open]')).toHaveCount(0);
});
test('merge: choose, convert, share, open, and find it again after a restart', async ({ p }) => {
  const { page } = p, files = [await pdf(p, 'A'), await pdf(p, 'B', 3)];
  await p.go('/tool/merge'); await p.pick(() => page.click('.empty'), files); await expect(page.locator('.files li')).toHaveCount(2); await expect(page.locator('.thumb img').first()).toBeVisible();
  await page.getByRole('button', { name: 'Merge', exact: true }).click(); await expect(page.locator('.outcome')).toContainText('created', { timeout: 120_000 });
  const [name] = p.saved(); expect(p.saved()).toHaveLength(1); expect((await pages(path.join(p.downloads, name))).map((x) => x.text)).toEqual(['A1', 'A2', 'B1', 'B2', 'B3']);
  await page.locator('.outcome').getByRole('button', { name: 'Share' }).click(); expect(p.calls).toContain(`share ["content://test/${name}"]`);
  expect(p.calls.filter((c) => c.startsWith('busy'))[0]).toBe('busy true'); expect(p.calls.filter((c) => c.startsWith('busy')).at(-1)).toBe('busy false');
  await page.reload(); await p.go('/'); await expect(page.locator('.recent')).toHaveCount(1); await expect(page.locator('.recent')).toContainText(name);
  await page.locator('.recent').getByRole('button').first().click(); await expect.poll(() => p.calls).toContain(`open content://test/${name}`);
});
test('images: photos of several kinds become a PDF, and a PDF becomes pictures in a folder of their own', async ({ p }) => {
  const { page } = p; await p.go('/tool/images-to-pdf'); await p.pick(() => page.click('.empty'), ['photo.jpg', 'quad.heic', 'quad.webp', 'quad.png'].map(fixture)); await expect(page.locator('.thumb img')).toHaveCount(4);
  await page.locator('aside footer .btn').click(); await expect(page.locator('.outcome')).toContainText('created', { timeout: 120_000 }); const [name] = p.saved(); expect(await pages(path.join(p.downloads, name))).toHaveLength(4);
  await p.go('/tool/pdf-to-images'); await p.pick(() => page.click('.empty'), [await pdf(p, 'Doc', 3)]); await page.locator('aside footer .btn').click(); await expect(page.locator('.outcome')).toContainText('created', { timeout: 120_000 });
  const pictures = p.saved().filter((f) => /\/.*\.(png|jpg)$/.test(f)); expect(pictures).toHaveLength(3); expect(new Set(pictures.map((f) => f.split('/')[0])).size).toBe(1); expect(readFileSync(path.join(p.downloads, pictures[0])).length).toBeGreaterThan(1000);
});
test('page editor: tap to select, move, rotate and save', async ({ p }) => {
  const { page } = p; await open(p, '/editor', await pdf(p, 'E', 4)); const sheet = (n: number) => page.locator('.sheet').nth(n);
  await sheet(1).click(); await sheet(2).click(); await expect(page.locator('.title')).toContainText('2 selected'); await sheet(2).click(); await expect(page.locator('.title')).toContainText('1 selected');
  await page.click('[aria-label="Move forward"]'); await page.click('[aria-label="Move forward"]'); await expect(page.locator('[aria-label="Move forward"]')).toBeEnabled(); await page.click('[title^="Rotate right"]');
  await page.getByRole('button', { name: 'Save', exact: true }).click(); await expect(toast(p)).toContainText('Saved');
  const out = await pages(path.join(p.downloads, p.saved()[0])); expect(out.map((x) => x.text)).toEqual(['E1', 'E3', 'E4', 'E2']); expect(out.map((x) => x.rotation)).toEqual([0, 0, 0, 90]);
});
test('annotate: a finger scrolls, writes, moves, zooms and copies', async ({ p }) => {
  const { page } = p; await open(p, '/annotate', await pdf(p, 'N', 5)); const text = page.locator('.item[data-kind="text"]'), top = () => page.locator('.pages').evaluate((e) => Math.round(e.scrollTop));
  const tool = (n: string) => page.getByRole('button', { name: n, exact: true }).click();
  // Scrolling with the text tool chosen must not start a text.
  await tool('Text'); await p.drag([200, 700], [200, 400]); await expect.poll(top).toBeGreaterThan(150); await expect(page.locator('.text-editor')).toHaveCount(0);
  // A tap on a page that is still moving only stops it.
  for (let last = -1, now = 0; last !== now; now = await top()) { last = now; await page.waitForTimeout(200); }
  await page.locator('.pages').evaluate((e) => { e.scrollTop = 0; }); await page.waitForTimeout(500);
  await p.tap(await at(p, 60, 60)); await expect(page.locator('.text-editor')).toBeFocused();
  // Screen keyboards build words in steps, and the last one may not be finished when the text is left.
  await p.cdp.send('Input.insertText', { text: 'Hello ' }); await p.cdp.send('Input.imeSetComposition', { text: 'wor', selectionStart: 3, selectionEnd: 3 }); await p.cdp.send('Input.imeSetComposition', { text: 'world', selectionStart: 5, selectionEnd: 5 });
  await p.tap(await at(p, 150, 340)); await expect(page.locator('.text-editor')).toHaveCount(0); await expect(text).toHaveCount(1); await expect(text).toContainText('Hello world');
  await tool('Select and move'); const spot = async () => { const b = (await text.boundingBox())!; return [b.x + b.width / 2, b.y + b.height / 2] as [number, number]; };
  // A finger scrolls over an item that is not selected; once it is selected, the finger moves it.
  await p.tap(await at(p, 150, 340)); const before = await spot(), scrolled = await top(); await p.tap(before); await expect(page.locator('.handle, .grip').first()).toBeVisible(); await p.drag(before, [before[0] + 60, before[1] + 90]); await expect.poll(async () => Math.round((await spot())[1] - before[1])).toBeGreaterThan(60); expect(await top()).toBe(scrolled);
  await p.tap(await at(p, 150, 340)); await tool('Pen'); await p.drag(await at(p, 40, 300), await at(p, 120, 330), await at(p, 220, 290)); await expect(page.locator('.item[data-kind="pen"]')).toHaveCount(1); await tool('Select and move'); await p.tap(await at(p, 280, 380));
  const width = async () => (await page.locator('.page').first().boundingBox())!.width, small = await width();
  await p.touch('touchStart', [[180, 400], [230, 400]]); for (let i = 1; i <= 10; i++) { await p.touch('touchMove', [[180 - i * 6, 400], [230 + i * 6, 400]]); await page.waitForTimeout(16); } await p.touch('touchEnd', []); await expect.poll(width).toBeGreaterThan(small * 2);
  await expect(page.locator('.item[data-kind="pen"]')).toHaveCount(1); await page.locator('.pages').evaluate((e) => { e.scrollTop = 0; e.scrollLeft = 0; });
  const [x, y] = await at(p, 80, 200); await page.locator('.page .ink').first().evaluate((e, [clientX, clientY]) => e.dispatchEvent(new MouseEvent('contextmenu', { clientX, clientY, bubbles: true, cancelable: true })), [x, y]); await expect(page.getByRole('button', { name: 'Copy text' })).toBeVisible();
  await page.getByRole('button', { name: 'Save', exact: true }).click(); await expect(toast(p)).toContainText('Saved'); const file = path.join(p.downloads, p.saved()[0]); expect((await pages(file))[0].text).toContain('Hello world');
});
test('sign: draw a signature with a finger, place it, save, and find it again', async ({ p }) => {
  const { page } = p; await open(p, '/sign', await pdf(p, 'S')); await expect(page.locator('dialog[open] h2')).toHaveText('New signature');
  const b = (await page.locator('.pad svg').boundingBox())!; await p.drag([b.x + 60, b.y + 130], [b.x + 120, b.y + 40], [b.x + 170, b.y + 150], [b.x + 280, b.y + 80]);
  await page.getByRole('button', { name: 'Use signature' }).click(); await expect(page.locator('dialog[open]')).toHaveCount(0); await p.tap(await at(p, 150, 100)); await expect(page.locator('.item[data-kind="ink"]')).toHaveCount(1);
  await page.getByRole('button', { name: 'Save', exact: true }).click(); await expect(toast(p)).toContainText('Saved'); expect(await dark(path.join(p.dir, 'S.pdf'), [90, 60, 120, 80])).toBe(0); expect(await dark(path.join(p.downloads, p.saved()[0]), [90, 60, 120, 80])).toBeGreaterThan(0.005);
  await page.reload(); await open(p, '/sign', path.join(p.dir, 'S.pdf')); await expect(page.locator('.signs .sign')).toHaveCount(1); await page.locator('.signs .sign button').first().click(); await p.tap(await at(p, 100, 100)); await expect(page.locator('.item[data-kind="ink"]')).toHaveCount(1);
});
test('problems are explained, and nothing is left behind', async ({ p }) => {
  const { page } = p; await p.go('/'); await writeFile(path.join(p.dir, 'empty.pdf'), '');
  await p.go('/tool/merge'); await p.pick(() => page.click('.empty'), [fixture('report.docx'), path.join(p.dir, 'empty.pdf'), await pdf(p, 'A'), await pdf(p, 'B')]);
  await expect(page.locator('body')).toContainText(/Word, Excel and PowerPoint|does not support/); p.fill(true);
  for (const bad of ['report.docx', 'empty.pdf']) { const li = page.locator('.files li', { hasText: bad }); if (await li.count()) await li.getByRole('button', { name: /remove/i }).click(); }
  await page.getByRole('button', { name: 'Merge', exact: true }).click(); await expect(page.locator('.outcome, .files')).toContainText([/not enough free space/], { timeout: 120_000 }); expect(p.saved()).toEqual([]);
  p.fill(false); await page.getByRole('button', { name: 'Retry' }).click(); await expect(page.locator('.outcome')).toContainText('created', { timeout: 120_000 }); expect(p.saved()).toHaveLength(1);
});
test('files from other apps are opened, and the back button closes one thing at a time', async ({ p }) => {
  const { page } = p; expect(await p.back()).toBe(false);
  await p.hand([await pdf(p, 'Shared')]); await expect(page.locator('main')).toContainText('Shared.pdf'); await expect(page.locator('main')).toContainText('Sign');
  await writeFile(path.join(p.dir, 'Nothing.pdf'), ''); await p.hand([path.join(p.dir, 'Nothing.pdf')]); await expect(toast(p)).toContainText('“Nothing.pdf”: This file is empty.');
  await p.go('/settings'); await page.getByRole('radio', { name: 'Dark' }).click(); await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark'); expect(p.calls.at(-1)).toBe('dark true');
  await page.getByRole('button', { name: /licen[cs]es/i }).click(); await expect(page.locator('dialog.licenses')).toContainText('DOCLY FOR ANDROID - THIRD-PARTY NOTICES'); expect(await p.back()).toBe(true); await expect(page.locator('dialog.licenses')).toHaveCount(0); await expect(page).toHaveURL(/settings$/);
  expect(await p.back()).toBe(true); await expect(page).not.toHaveURL(/settings$/);
});
