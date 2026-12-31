import path from 'node:path';
import { readFileSync } from 'node:fs';
import { writeFile } from 'node:fs/promises';
import { expect, test } from '@playwright/test';
import { PDFDocument, StandardFonts } from '@cantoo/pdf-lib';
import sharp from 'sharp';
import { pdfium } from '../../electron/engine/tools/pdfium';
import { fixture, launch, type Harness } from './app';
import { dropFiles, go, makePdf, pages } from './util';

let h: Harness;
const f = (n: string) => path.join(h.dir, n);
const sheet = (n = 1) => h.page.locator(`.page[data-page="${n}"]`);
const item = (kind: string) => h.page.locator(`.item[data-kind="${kind}"]`);
const box = () => h.page.locator('.text-editor');
const tool = (name: string) => h.page.getByRole('button', { name, exact: true }).click();
test.beforeAll(async () => { h = await launch(); });
test.afterAll(async () => { const { errors } = h; await h.close(); expect(errors).toEqual([]); });

async function open(file: string): Promise<void> {
  await go(h, '/'); await go(h, '/annotate');
  if (await h.page.locator('.page').count()) { const dirty = await h.page.locator('.dot').count(); await h.page.click('[aria-label="Close document"]'); if (dirty) await h.page.click('text="Discard"'); }
  await h.pick([file]); await h.page.click('.empty'); await expect(sheet()).toBeVisible();
  await h.page.waitForFunction(() => (document.querySelector('.page img') as HTMLImageElement).naturalWidth > 0);
}
/** Mouse position for a point of the page, in PDF points. */
async function at(x: number, y: number, n = 1): Promise<[number, number]> {
  const b = (await sheet(n).boundingBox())!, w = Number((await sheet(n).locator('.ink').getAttribute('viewBox'))!.split(' ')[2]);
  return [b.x + (x * b.width) / w, b.y + (y * b.width) / w];
}
async function drag(points: [number, number][], n = 1): Promise<void> {
  const [first, ...rest] = await Promise.all(points.map((p) => at(...p, n)));
  await h.page.mouse.move(...first); await h.page.mouse.down(); for (const p of rest) await h.page.mouse.move(...p, { steps: 6 }); await h.page.mouse.up();
}
async function write(text: string, x: number, y: number): Promise<void> { await tool('Text'); await h.page.mouse.click(...(await at(x, y))); await expect(box()).toBeFocused(); await h.page.keyboard.type(text); await h.page.keyboard.press('Escape'); await expect(box()).toHaveCount(0); }
async function save(name: string): Promise<string> { await h.saveAs(f(name)); await h.page.click('text=Save as…'); await expect(h.page.locator('.toast').last()).toContainText(`Saved “${name}”`); return f(name); }
type Raw = { data: Buffer; width: number; height: number };
async function saved(file: string, width: number, page = 0): Promise<Raw> { const d = (await pdfium()).open(file); try { const s = d.pageSize(page); return d.render(page, width, (width * s.height) / s.width); } finally { d.close(); } }

test('what is on screen is what the saved PDF shows', async () => {
  const doc = await PDFDocument.create(); const font = await doc.embedFont(StandardFonts.Helvetica);
  doc.addPage([500, 640]).drawText('Original', { x: 40, y: 560, size: 40, font }); await writeFile(f('look.pdf'), await doc.save());
  await open(f('look.pdf'));
  await write('AVA Toffee fi\nSecond line', 60, 180);
  await h.page.fill('[aria-label="Text size"]', '30'); await h.page.getByRole('button', { name: 'Bold' }).click();
  await tool('Pen'); await drag([[60, 330], [120, 290], [180, 350], [240, 300]]);
  await tool('Highlighter'); await drag([[40, 68], [190, 68]]);
  await tool('Arrow'); await drag([[300, 300], [430, 340]]);
  await tool('Ellipse'); await drag([[300, 380], [430, 460]]);
  await h.pick([fixture('quad.png')]); await tool('Image'); await expect(item('image')).toHaveCount(1);
  await h.page.keyboard.press('Escape'); await h.page.mouse.move(0, 0);
  await h.page.addStyleTag({ content: '.page { box-shadow: none !important; }' });
  await expect(h.page.locator('.frame-line')).toHaveCount(0);
  await h.page.waitForTimeout(300);
  await sheet().evaluate((e) => e.scrollIntoView({ block: 'start' }));
  const box = (await sheet().boundingBox())!, view = await h.page.evaluate(() => innerHeight);
  const clip = { x: box.x, y: box.y, width: box.width, height: Math.min(box.height, view - box.y) };
  const shot = await sharp(await h.page.screenshot({ clip, animations: 'disabled' })).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  const file = await save('look-out.pdf'), pdf = await saved(file, shot.info.width);
  // Compares blurred brightness, so that only misplaced or missing content counts, not edge smoothing.
  const soft = (r: Raw, height: number) => sharp(r.data, { raw: { width: r.width, height: r.height, channels: 4 } }).extract({ left: 0, top: 0, width: shot.info.width, height }).removeAlpha().blur(2).raw().toBuffer();
  const rows = Math.min(pdf.height, shot.info.height), [a, b] = await Promise.all([soft({ data: shot.data, width: shot.info.width, height: shot.info.height }, rows), soft(pdf, rows)]);
  let different = 0; for (let i = 0; i < a.length; i++) if (Math.abs(a[i] - b[i]) > 60) different++;
  expect(different / a.length).toBeLessThan(0.0015);
  const [{ text }] = await pages(file); for (const t of ['Original', 'AVA Toffee fi', 'Second line']) expect(text).toContain(t);
});
test('move, resize, restyle, duplicate, delete, undo and redo', async () => {
  await makePdf(f('edit.pdf'), 'P', 2); await open(f('edit.pdf')); const { page } = h;
  await tool('Rectangle'); await drag([[50, 50], [100, 90]]); await expect(item('rectangle')).toHaveCount(1); await expect(page.locator('.handle')).toHaveCount(4);
  const left = async () => ((await item('rectangle').first().locator('path').first().getAttribute('d'))!.match(/[\d.]+/g)!.slice(0, 2).map(Number));
  await drag([[50, 70], [80, 90]]); await expect.poll(async () => (await left()).map(Math.round)).toEqual([80, 70]);
  await page.keyboard.press('ArrowRight'); await page.keyboard.press('ArrowRight'); await expect.poll(async () => (await left()).map(Math.round)).toEqual([82, 70]);
  await page.keyboard.press('Control+z'); await expect.poll(async () => (await left()).map(Math.round)).toEqual([80, 70]);
  const corner = (await page.locator('[data-handle="se"]').boundingBox())!; await page.mouse.move(corner.x + 5, corner.y + 5); await page.mouse.down(); await page.mouse.move(corner.x + 65, corner.y + 65, { steps: 4 }); await page.mouse.up();
  await expect.poll(async () => (await item('rectangle').locator('path').first().boundingBox())!.width).toBeGreaterThan(100);
  await page.click('[aria-label="Colour #0f6cbd"]'); await expect(item('rectangle').locator('path').first()).toHaveAttribute('stroke', '#0f6cbd');
  await page.keyboard.press('Control+d'); await expect(item('rectangle')).toHaveCount(2); await page.keyboard.press('Delete'); await expect(item('rectangle')).toHaveCount(1);
  for (let i = 0; i < 7; i++) await page.keyboard.press('Control+z'); await expect(item('rectangle')).toHaveCount(0); await expect(page.locator('.dot')).toHaveCount(0); await expect(page.getByText('Save as…')).toBeDisabled();
  await page.keyboard.press('Control+y'); await expect(item('rectangle')).toHaveCount(1);
});
test('typing right after the click loses no letters', async () => {
  await makePdf(f('fast.pdf'), 'P', 1); await open(f('fast.pdf'));
  for (let i = 0; i < 15; i++) {
    await tool('Text'); await h.page.mouse.click(...(await at(20 + i * 8, 20 + i * 16))); await h.page.keyboard.type('Plate'); await expect(box()).toHaveText('Plate', { timeout: 1000 });
    await h.page.keyboard.press('Escape'); await expect(item('text')).toHaveCount(i + 1);
  }
});
test('a part of the text can be selected with the mouse and styled on its own', async () => {
  await makePdf(f('part.pdf'), 'P', 1); await open(f('part.pdf')); const { page } = h;
  await write('Pay the red part now', 30, 60);
  // The text is selected as a whole now: dragging inside it marks a part.
  const spot = async (n: number, part = 0) => page.evaluate(([i, p]) => { const t = document.querySelectorAll('.item[data-kind="text"] text')[p] as SVGTextElement, q = t.getStartPositionOfChar(i).matrixTransform(t.getScreenCTM()!); return [q.x + 0.5, q.y - 4] as [number, number]; }, [n, part]);
  const from = await spot(8), to = await spot(16); await page.mouse.move(...from); await page.mouse.down(); await page.mouse.move((from[0] + to[0]) / 2, from[1], { steps: 3 }); await page.mouse.move(...to, { steps: 3 }); await page.mouse.up();
  expect(await page.evaluate(() => getSelection()!.toString())).toBe('red part');
  await page.click('[aria-label="Colour #d13438"]'); await tool('Bold'); await page.fill('[aria-label="Text size"]', '22'); await expect(box()).toBeVisible();
  await page.click('[aria-label="Font"]'); await page.getByRole('menuitemradio', { name: /Caveat/ }).click(); await expect(page.locator('[aria-label="Font"]')).toContainText('Caveat');
  await page.keyboard.press('Control+c'); await page.keyboard.press('End'); await page.keyboard.type('!'); await page.keyboard.press('Enter'); await page.keyboard.press('Control+v'); await page.keyboard.press('Escape');
  await expect(item('text').locator('text')).toHaveText(['Pay the ', 'red part', ' now!', 'red part']);
  const looks = await item('text').locator('text').evaluateAll((l) => l.map((t) => [t.getAttribute('font-family'), t.getAttribute('font-size'), t.getAttribute('font-weight'), t.getAttribute('fill')].join()));
  expect(looks).toEqual(['Docly sans,14,400,#1b1b26', 'Docly caveat,22,700,#d13438', 'Docly sans,14,400,#1b1b26', 'Docly sans,14,400,#1b1b26']);
  const out = await save('part-out.pdf'), d = (await pdfium()).open(out), chars = d.chars(0); d.close();
  const red = chars.filter((c) => c.color === 'd13438' && c.text.trim()); expect(red.map((c) => c.text).join('')).toBe('redpart'); expect(red.every((c) => /Caveat/.test(c.font))).toBe(true);
});
test('a text moves by its frame, or by dragging it before it is selected', async () => {
  await makePdf(f('move.pdf'), 'P', 1); await open(f('move.pdf')); const { page } = h, x = async () => Math.round(Number(await item('text').locator('text').getAttribute('x')));
  await write('Move me', 40, 60); expect(await x()).toBe(40);
  const [l, t] = await at(40, 60), b = (await page.locator('.frame-line').boundingBox())!, k = (await at(41, 60))[0] - l;
  await page.mouse.move(b.x + 20, b.y); await page.mouse.down(); await page.mouse.move(b.x + 20 + 50 * k, b.y + 20 * k, { steps: 4 }); await page.mouse.up(); await expect.poll(x).toBe(90); await expect(box()).toHaveCount(0);
  await page.keyboard.press('Escape'); await expect(page.locator('.frame-line')).toHaveCount(0);
  await page.mouse.move(l + 60 * k, t + 20 * k); await page.mouse.down(); await page.mouse.move(l + 90 * k, t + 20 * k, { steps: 4 }); await page.mouse.up(); await expect.poll(x).toBe(120); await expect(item('text').locator('text')).toHaveText('Move me');
});
test('every font in the list loads and can be used', async () => {
  await makePdf(f('fonts.pdf'), 'P', 1); await open(f('fonts.pdf')); const { page } = h; await write('Font', 40, 60);
  await page.click('[aria-label="Font"]'); await expect(page.locator('.fonts button > span')).toHaveCount(15); const names = await page.locator('.fonts button > span').allTextContents(); await page.keyboard.press('Escape'); await expect(page.locator('.fonts')).toHaveCount(0);
  for (const name of names) { await page.click('[aria-label="Font"]'); await page.locator('.fonts button').filter({ has: page.getByText(name, { exact: true }) }).click(); await expect(page.locator('[aria-label="Font"]')).toHaveText(name); }
  await expect.poll(() => page.evaluate(() => [...document.fonts].filter((x) => x.status !== 'loaded').length)).toBe(0); await save('fonts-out.pdf');
});
test('editing keys: word delete, cut, line breaks, undo and redo inside the text', async () => {
  await makePdf(f('keys.pdf'), 'P', 1); await open(f('keys.pdf')); const { page } = h, k = (x: string) => page.keyboard.press(x), text = () => box().evaluate((e) => e.textContent);
  await tool('Text'); await page.mouse.click(...(await at(40, 60))); await page.keyboard.type('one two three');
  await k('Control+Backspace'); expect(await text()).toBe('one two '); await k('Backspace'); await k('Enter'); await k('Enter'); await page.keyboard.type('x'); expect(await text()).toBe('one two\n\nx');
  await k('Backspace'); await k('Backspace'); await k('Backspace'); expect(await text()).toBe('one two'); await k('Home'); await k('Delete'); expect(await text()).toBe('ne two');
  await k('Control+z'); expect(await text()).toBe('one two'); await k('Control+y'); expect(await text()).toBe('ne two');
  await k('Control+a'); await k('Control+x'); expect(await text()).toBe(''); await page.keyboard.type('é'); await k('Control+v'); expect(await text()).toBe('éne two');
  await k('ArrowLeft'); await k('Shift+ArrowLeft'); await k('Shift+ArrowLeft'); await page.keyboard.type('_'); expect(await text()).toBe('éne _o');
});
test('text of the document can be selected and copied', async () => {
  await makePdf(f('copy.pdf'), 'Word ', 2); await open(f('copy.pdf')); const { page } = h, clip = () => h.app.evaluate(({ clipboard }) => clipboard.readText());
  await h.app.evaluate(({ clipboard }) => clipboard.writeText(''));
  await drag([[62, 200], [215, 205]]); await expect(page.locator('.marked')).toHaveCount(1); await page.keyboard.press('Control+c'); expect(await clip()).toBe('Word');
  await page.mouse.click(...(await at(20, 30))); await expect(page.locator('.marked')).toHaveCount(0);
  await page.mouse.dblclick(...(await at(100, 200))); await expect(page.locator('.marked')).toHaveCount(1); await page.keyboard.press('Control+a'); await page.getByRole('button', { name: 'Copy text' }).click(); expect(await clip()).toBe('Word 1');
});
test('text: long lines break, double-click edits, empty text disappears', async () => {
  await makePdf(f('text.pdf'), 'P', 1); await open(f('text.pdf')); const { page } = h;
  await write('This sentence is far too long to fit on one line of such a narrow page', 100, 60); expect(await item('text').locator('text').count()).toBeGreaterThan(2);
  const right = await item('text').boundingBox(), sheetBox = (await sheet().boundingBox())!; expect(right!.x + right!.width).toBeLessThanOrEqual(sheetBox.x + sheetBox.width);
  await page.keyboard.press('Escape'); await page.mouse.dblclick(...(await at(120, 62))); await expect(box()).toBeFocused(); await page.keyboard.press('Control+a'); await page.keyboard.type('Short'); await page.mouse.click(...(await at(250, 300)));
  await expect(item('text').locator('text')).toHaveText(['Short']);
  await write('   ', 60, 200); await expect(item('text')).toHaveCount(1);
  const out = await save('text-out.pdf'); const [p] = await pages(out); expect(p.text).toContain('Short'); expect(p.text).not.toContain('sentence'); await expect(page.locator('.dot')).toHaveCount(0);
});
test('drops images where they land, on any page, and refuses other files', async () => {
  await makePdf(f('drop.pdf'), 'P', 5); await open(f('drop.pdf')); const { page } = h;
  await page.fill('[aria-label="Page number"]', '4'); await page.keyboard.press('Enter'); await expect(sheet(4)).toBeInViewport(); await expect(page.locator('[aria-label="Page number"]')).toHaveValue('4');
  await dropFiles(page, '.page[data-page="4"]', [fixture('quad.jpg')]); await expect(sheet(4).locator('image')).toHaveCount(1);
  await dropFiles(page, '.area', [f('drop.pdf')]); await expect(page.locator('.toast').last()).toContainText('cannot use');
  const blank = async (file: string, n: number) => { const r = await saved(file, 300, n); let c = 0; for (let i = 0; i < r.data.length; i += 4) if (Math.abs(r.data[i] - r.data[i + 1]) > 60) c++; return c === 0; };
  const out = await save('drop-out.pdf'); expect(await Promise.all([0, 1, 2, 3, 4].map((n) => blank(out, n)))).toEqual([true, true, true, false, true]);
});
test('replacing the original continues from the new file; unsaved work is not lost by accident', async () => {
  await makePdf(f('own.pdf'), 'P', 1); await open(f('own.pdf')); const { page } = h, before = readFileSync(f('own.pdf'));
  await write('Mine', 60, 60); expect(readFileSync(f('own.pdf')).equals(before)).toBe(true);
  await save('own.pdf'); await expect(item('text')).toHaveCount(0); await expect(page.locator('.dot')).toHaveCount(0); expect((await pages(f('own.pdf')))[0].text).toContain('Mine');
  await write('More', 60, 100); await go(h, '/settings'); await go(h, '/annotate'); await expect(item('text')).toHaveCount(1);
  await page.click('[aria-label="Close document"]'); await expect(page.locator('dialog[open]')).toContainText('Discard your changes?'); await page.click('text="Keep editing"');
  const asked = await h.app.evaluate(({ BrowserWindow, dialog }) => { const seen: string[] = [], was = dialog.showMessageBoxSync; dialog.showMessageBoxSync = ((_w: unknown, o: { message: string }) => { seen.push(o.message); return 0; }) as never; BrowserWindow.getAllWindows()[0].close(); dialog.showMessageBoxSync = was; return seen; });
  expect(asked).toEqual(['“own.pdf” has unsaved changes']);
});
test('a 1500-page document opens quickly and drawing stays smooth', async () => {
  await makePdf(f('huge.pdf'), 'P', 1500); const t = Date.now(); await open(f('huge.pdf')); expect(Date.now() - t).toBeLessThan(15_000);
  await tool('Pen');
  await h.page.evaluate(() => { const w = window as unknown as { worst: number }; w.worst = 0; let last = performance.now(); const tick = (n: number) => { w.worst = Math.max(w.worst, n - last); last = n; requestAnimationFrame(tick); }; requestAnimationFrame(tick); });
  await drag([[50, 50], [200, 100], [60, 160], [220, 220], [80, 280]]); await expect(item('pen')).toHaveCount(1);
  expect(await h.page.evaluate(() => (window as unknown as { worst: number }).worst)).toBeLessThan(250);
});
