import path from 'node:path';
import { readFileSync } from 'node:fs';
import { expect, test } from '@playwright/test';
import { launch, type Harness } from './app';
import { dropFiles, go, makePdf, pages } from './util';

let h: Harness;
const f = (n: string) => path.join(h.dir, n);
const cell = (i: number) => h.page.locator('.cell').nth(i);
const order = async (file: string) => (await pages(file)).map((p) => p.text);
test.beforeAll(async () => { h = await launch(); });
test.afterAll(async () => { const { errors } = h; await h.close(); expect(errors).toEqual([]); });
const open = async (name: string, n: number, label = 'P') => { await makePdf(f(name), label, n); await go(h, '/'); await go(h, '/editor'); if (await h.page.locator('.cell').count()) { const dirty = await h.page.locator('.dot').count(); await h.page.click('[aria-label="Close document"]'); if (dirty) await h.page.click('text="Discard"'); } await h.pick([f(name)]); await h.page.click('.empty'); await expect(h.page.locator('.cell')).toHaveCount(n); };
const save = async (name: string) => { await h.saveAs(f(name)); await h.page.click('text=Save as…'); await expect(h.page.locator('.toast').last()).toContainText(`Saved “${name}”`); };

test('thumbnails load, drag moves pages, saved order matches', async () => {
  await open('drag.pdf', 6);
  await h.page.waitForFunction(() => [...document.querySelectorAll('.cell img')].every((i) => (i as HTMLImageElement).naturalWidth > 0));
  const box = (await cell(4).boundingBox())!;
  await cell(0).dragTo(cell(4), { targetPosition: { x: box.width - 10, y: 60 } });
  await save('dragged.pdf'); expect(await order(f('dragged.pdf'))).toEqual(['P2', 'P3', 'P4', 'P5', 'P1', 'P6']);
  await expect(h.page.locator('.dot')).toHaveCount(0);
});
test('moves several selected pages together', async () => {
  await open('multi.pdf', 5); await cell(1).click(); await cell(3).click({ modifiers: ['Control'] });
  await cell(3).dragTo(cell(0), { targetPosition: { x: 8, y: 60 } }); await save('multi-out.pdf'); expect(await order(f('multi-out.pdf'))).toEqual(['P2', 'P4', 'P1', 'P3', 'P5']);
});
test('select, rotate, duplicate, delete, undo and redo with mouse and keyboard', async () => {
  await open('edit.pdf', 5); const { page } = h;
  await cell(0).click(); await cell(2).click({ modifiers: ['Shift'] }); await expect(page.locator('.cell.on')).toHaveCount(3);
  await cell(0).click(); await page.click('[aria-label="Rotate right"]'); await page.keyboard.press('Control+d'); await expect(page.locator('.cell')).toHaveCount(6);
  await cell(5).click(); await page.keyboard.press('Delete'); await expect(page.locator('.cell')).toHaveCount(5);
  await page.keyboard.press('Control+z'); await expect(page.locator('.cell')).toHaveCount(6); await page.keyboard.press('Control+y'); await expect(page.locator('.cell')).toHaveCount(5);
  await page.keyboard.press('Control+a'); await page.keyboard.press('Delete'); await expect(page.locator('.toast').last()).toContainText('at least one page'); await expect(page.locator('.cell')).toHaveCount(5);
  await save('edited.pdf'); const r = await pages(f('edited.pdf')); expect(r.map((x) => x.text)).toEqual(['P1', 'P1', 'P2', 'P3', 'P4']); expect(r.map((x) => x.rotation)).toEqual([90, 90, 0, 0, 0]);
});
test('insert blank, insert and replace from another PDF, extract', async () => {
  await open('base.pdf', 3); const { page } = h; await makePdf(f('other.pdf'), 'Q', 3);
  await cell(0).click(); await page.click('text="Insert"'); await page.click('text="Blank page"'); await expect(page.locator('.cell')).toHaveCount(4);
  await cell(3).click(); await h.pick([f('other.pdf')]); await page.click('.toolbar >> text=Replace'); await page.locator('dialog[open]').getByText('Clear').click(); await page.click('.thumb >> nth=1'); await page.locator('dialog[open]').getByText('Replace', { exact: true }).click();
  await expect(page.locator('.cell')).toHaveCount(4);
  await dropFiles(page, '.area', [f('other.pdf')]); await page.locator('dialog[open]').getByText('Insert', { exact: true }).click(); await expect(page.locator('.cell')).toHaveCount(7);
  await save('mixed.pdf'); expect(await order(f('mixed.pdf'))).toEqual(['P1', '', 'P2', 'Q2', 'Q1', 'Q2', 'Q3']);
  await cell(0).click(); await cell(3).click({ modifiers: ['Control'] }); await h.saveAs(f('extract.pdf')); await page.click('text="Extract"'); await expect(page.locator('.toast').last()).toContainText('Extracted'); expect(await order(f('extract.pdf'))).toEqual(['P1', 'Q2']);
});
test('saving over the original only happens when chosen, then editing continues', async () => {
  await open('own.pdf', 4); const before = readFileSync(f('own.pdf'));
  await cell(0).click(); await h.page.keyboard.press('Delete'); expect(readFileSync(f('own.pdf')).equals(before)).toBe(true);
  await save('own.pdf'); expect(await order(f('own.pdf'))).toEqual(['P2', 'P3', 'P4']); await expect(h.page.locator('.cell')).toHaveCount(3);
  await cell(0).click(); await h.page.keyboard.press('Delete'); await save('own.pdf'); expect(await order(f('own.pdf'))).toEqual(['P3', 'P4']);
});
test('viewer: open, navigate, zoom, close; context menu; unsaved warning', async () => {
  await open('view.pdf', 3); const { page } = h;
  await cell(0).dblclick(); await expect(page.locator('dialog[open] b')).toHaveText('Page 1 of 3'); await page.keyboard.press('ArrowRight'); await expect(page.locator('dialog[open] b')).toHaveText('Page 2 of 3');
  await page.keyboard.press('+'); await expect(page.locator('.pct')).toHaveText('125%'); await page.keyboard.press('Escape'); await expect(page.locator('dialog[open]')).toHaveCount(0);
  await cell(1).click({ button: 'right' }); await page.locator('.context').getByText('Rotate right').click(); await page.click('[aria-label="Close document"]'); await expect(page.locator('dialog[open]')).toContainText('Discard your changes?'); await page.click('text="Keep editing"'); await expect(page.locator('.cell')).toHaveCount(3);
});
test('closing the window with unsaved edits asks first', async () => {
  await open('unsaved.pdf', 3); await cell(0).click(); await h.page.keyboard.press('Delete'); await expect(h.page.locator('.dot')).toHaveCount(1);
  const ask = () => h.app.evaluate(({ BrowserWindow, dialog }) => {
    const seen: string[] = [], before = dialog.showMessageBoxSync;
    dialog.showMessageBoxSync = ((_w: unknown, o: { message: string }) => { seen.push(o.message); return 0; }) as never;
    BrowserWindow.getAllWindows()[0].close(); dialog.showMessageBoxSync = before;
    return { seen, open: BrowserWindow.getAllWindows().length };
  });
  expect(await ask()).toEqual({ seen: ['“unsaved.pdf” has unsaved changes'], open: 1 });
  await expect(h.page.locator('.cell')).toHaveCount(2);
});
test('a 1500-page document opens quickly and stays responsive', async () => {
  const t = Date.now(); await open('huge.pdf', 1500); expect(Date.now() - t).toBeLessThan(90_000);
  const start = Date.now(); await h.page.keyboard.press('Control+a'); await h.page.click('[aria-label="Rotate left"]'); await expect(cell(0).locator('.sheet')).toHaveAttribute('style', /rotate\(270deg\)/); expect(Date.now() - start).toBeLessThan(30_000);
  await h.page.evaluate(() => document.querySelector('.grid')!.scrollTo(0, 1e7)); await h.page.waitForFunction(() => { const i = [...document.querySelectorAll('.cell img')].at(-1) as HTMLImageElement; return i.naturalWidth > 0; }, undefined, { timeout: 60_000 });
  await save('huge-out.pdf'); expect((await pages(f('huge-out.pdf'))).length).toBe(1500);
});
