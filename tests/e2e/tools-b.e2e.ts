import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { expect, test } from '@playwright/test';
import { launch, type Harness } from './app';
import { go, makePdf, pages } from './util';

let h: Harness;
const f = (n: string) => path.join(h.dir, n);
const run = () => h.page.click('aside footer .btn');
const outcome = () => h.page.locator('.outcome');
test.beforeAll(async () => { h = await launch(); await makePdf(f('one.pdf'), 'A', 2); await makePdf(f('two.pdf'), 'B', 3); await makePdf(f('three.pdf'), 'C', 1); });
test.afterAll(async () => { const { errors } = h; await h.close(); expect(errors).toEqual([]); });

test('protect, then open with a wrong and a right password, then unlock', async () => {
  const { page } = h; await go(h, '/tool/protect'); await h.pick([await makePdf(f('secret.pdf'), 'S', 2)]); await page.click('.empty');
  await expect(page.locator('aside footer')).toContainText('Enter a password'); await page.locator('aside app-password input').first().fill('hunter2'); await run(); await expect(outcome()).toContainText('1 file created');
  await go(h, '/tool/unlock'); await h.pick([f('secret - protected.pdf')]); await page.click('.empty');
  const li = page.locator('li'); await expect(li).toContainText('protected by a password'); await li.locator('input').fill('nope'); await li.getByText('Unlock').click(); await expect(li).toContainText('not correct');
  await li.locator('input').fill('hunter2'); await li.getByText('Unlock').click(); await expect(li).toContainText('2 pages'); await run(); await expect(outcome()).toContainText('1 file created');
  expect(await pages(f('secret - protected - unlocked.pdf'))).toHaveLength(2);
});
test('the password of a protected PDF can be typed in the page editor and in Annotate', async () => {
  const { page } = h, dialog = page.locator('dialog[open]');
  for (const [route, shown] of [['/editor', '.cell'], ['/annotate', '.page']]) {
    await go(h, route); await h.pick([f('secret - protected.pdf')]); await page.click('.empty'); await expect(dialog).toContainText('Password required');
    await dialog.locator('header h2').click(); await expect(dialog).toHaveCount(1); await page.mouse.click(5, 300); await expect(dialog).toHaveCount(0);
    for (const close of [() => page.keyboard.press('Escape'), () => page.click('[aria-label="Close"]')]) { await page.click('.empty'); await expect(dialog).toContainText('Password required'); await close(); await expect(dialog).toHaveCount(0); }
    // As fast as a password manager.
    await page.click('.empty'); await dialog.locator('input').click(); await Promise.all([...'hunter2', 'Enter'].map((k) => page.keyboard.press(k))); await expect(page.locator(shown)).toHaveCount(2); await expect(dialog).toHaveCount(0);
  }
});
test('invalid page range gives a clear message; split works after fixing it', async () => {
  const { page } = h; await go(h, '/tool/split'); await h.pick([f('two.pdf')]); await page.click('.empty');
  await page.fill('[aria-label="Range 1"]', '2-9'); await run(); await expect(outcome()).toContainText('Page 9 does not exist');
  await page.fill('[aria-label="Range 1"]', '1-2'); await page.click('text="Add"'); await page.fill('[aria-label="Range 2"]', '3'); await run(); await expect(outcome()).toContainText('2 files created');
  expect((await pages(path.join(h.dir, 'two - split', 'two - pages 1-2.pdf'))).map((p) => p.text)).toEqual(['B1', 'B2']);
});
test('watermark, page numbers and metadata from the interface', async () => {
  const { page } = h;
  await go(h, '/tool/watermark'); await h.pick([f('one.pdf')]); await page.click('.empty'); await page.fill('#wm', 'DRAFT'); await expect(page.locator('svg text').first()).toHaveText('DRAFT'); await run(); await expect(outcome()).toContainText('1 file created');
  expect((await pages(f('one - watermarked.pdf')))[1].text).toContain('DRAFT');
  await go(h, '/tool/page-numbers'); await h.pick([f('two.pdf')]); await page.click('.empty'); await page.selectOption('#fmt', 'Page {n} of {total}'); await run(); await expect(outcome()).toContainText('1 file created');
  expect((await pages(f('two - numbered.pdf')))[2].text).toContain('Page 3 of 3');
  await go(h, '/tool/metadata'); await h.pick([f('one.pdf')]); await page.click('.empty'); await page.fill('#m-title', 'My title'); await run(); await expect(outcome()).toContainText('1 file created');
  await page.click('text="Clear"'); await h.pick([f('one - info.pdf')]); await page.click('.empty'); await expect(page.locator('#m-title')).toHaveValue('My title');
});
test('originals that disappear are reported clearly; activity and recents list the work', async () => {
  const { page } = h; await go(h, '/tool/rotate'); const gone = await makePdf(f('gone.pdf'), 'G', 1); await h.pick([gone]); await page.click('.empty'); await expect(page.locator('li')).toContainText('1 page');
  writeFileSync(gone, ''); await run(); await expect(outcome()).toContainText('empty');
  await page.click('nav >> text=Activity'); await expect(page.locator('h1')).toHaveText('Activity'); await expect(page.locator('li')).toHaveCount(8); await page.click('text="Clear finished"'); await expect(page.locator('h2')).toHaveText('Nothing here yet');
  await page.click('nav >> text=Home'); await expect(page.locator('.recent')).toHaveCount(6); await expect(page.locator('.recent').first()).toContainText('one - info');
});
test('activity shows the latest work first, and the saved list of recent files stays short', async () => {
  const { page } = h; const files = await Promise.all(Array.from({ length: 22 }, (_, i) => makePdf(f(`many ${i + 1}.pdf`), 'M', 1)));
  await go(h, '/tool/rotate'); if (await page.getByText('Clear', { exact: true }).count()) await page.click('text="Clear"'); await h.pick(files); await page.click('.empty'); await expect(page.locator('li')).toHaveCount(22); await run(); await expect(outcome()).toContainText('22 files created');
  await page.click('nav >> text=Activity'); await expect(page.locator('li')).toHaveCount(20); await page.click('text="Show 2 older"'); await expect(page.locator('li')).toHaveCount(22);
  expect(JSON.parse(readFileSync(f('profile/recents.json'), 'utf8'))).toHaveLength(10);
});
