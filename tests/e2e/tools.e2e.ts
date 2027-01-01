import { existsSync, readdirSync, copyFileSync } from 'node:fs';
import path from 'node:path';
import { expect, test } from '@playwright/test';
import { fixture, launch, type Harness } from './app';
import { dropFiles, go, makePdf, pages } from './util';

let h: Harness;
const f = (n: string) => path.join(h.dir, n);
const run = () => h.page.click('aside footer .btn');
const outcome = () => h.page.locator('.outcome');
test.beforeAll(async () => { h = await launch(); await makePdf(f('one.pdf'), 'A', 2); await makePdf(f('two.pdf'), 'B', 3); await makePdf(f('three.pdf'), 'C', 1); });
test.afterAll(async () => { const { errors } = h; await h.close(); expect(errors).toEqual([]); });

test('merge: file dialog, drag to reorder, page selection, result', async () => {
  const { page } = h; await go(h, '/tool/merge');
  await h.pick(['one.pdf', 'two.pdf', 'three.pdf'].map(f));
  await page.click('.empty'); await expect(page.locator('li')).toHaveCount(3);
  // The real mouse of the computer also moves over this window, which can interrupt the one of the test.
  await expect(async () => {
    await page.locator('li', { hasText: 'three.pdf' }).dragTo(page.locator('li').nth(0), { targetPosition: { x: 200, y: 5 }, steps: 10 });
    await expect(page.locator('li').first()).toContainText('three.pdf', { timeout: 2_000 });
  }).toPass({ timeout: 30_000 });
  await page.locator('li', { hasText: 'two.pdf' }).getByRole('button', { name: 'Pages' }).click(); await page.click('app-page-picker .thumb >> nth=0'); await page.click('app-page-picker .thumb >> nth=2'); await page.click('text="Use these pages"');
  await expect(page.locator('li', { hasText: 'two.pdf' })).toContainText('using 1, 3');
  await run(); await expect(outcome()).toContainText('1 file created');
  expect((await pages(f('three - merged.pdf'))).map((p) => p.text)).toEqual(['C1', 'A1', 'A2', 'B1', 'B3']);
});
test('batch: each file has its own status, failures can be retried', async () => {
  const { page } = h; await go(h, '/tool/office-to-pdf');
  for (const n of ['report.docx', 'sales.xlsx', 'notes-utf8.txt', 'fake.docx']) copyFileSync(fixture(n), f(n));
  await h.pick(['report.docx', 'sales.xlsx', 'notes-utf8.txt', 'fake.docx'].map(f)); await page.click('.empty'); await run();
  await expect(page.locator('.run')).toBeVisible(); await expect(outcome()).toContainText('3 files created', { timeout: 120_000 }); await expect(outcome()).toContainText('1 file failed');
  await expect(page.locator('li', { hasText: 'fake.docx' })).toContainText('damaged'); await expect(page.locator('li', { hasText: 'report.docx' })).toContainText('Done');
  copyFileSync(fixture('report.docx'), f('fake.docx')); // The user repairs the file, then retries.
  await outcome().getByText('Retry').click(); await expect(outcome()).toContainText('4 files created', { timeout: 120_000 });
  expect(await pages(f('fake.pdf'))).toHaveLength(2);
});
test('cancel stops the batch and leaves nothing behind', async () => {
  const { page } = h; await go(h, '/tool/pdf-to-images');
  const big = [1, 2, 3, 4].map((i) => makePdf(f(`big${i}.pdf`), 'X', 300)); await dropFiles(page, '.files', await Promise.all(big));
  await expect(page.locator('li')).toHaveCount(4); await page.selectOption('#dpi', '300'); await run();
  await page.waitForFunction(() => [...document.querySelectorAll('li .progress i')].some((i) => parseFloat((i as HTMLElement).style.width) > 1));
  await page.click('.run >> text=Cancel'); await expect(outcome()).toContainText('Cancelled');
  expect(readdirSync(h.dir).filter((n) => n.includes('images') || n.endsWith('.part'))).toEqual([]);
  expect(readdirSync(path.join(h.dir, 'profile/temp')).filter((n) => n.startsWith('job-'))).toEqual([]);
});
test('compress shows sizes and percentage', async () => {
  const { page } = h; await go(h, '/tool/images-to-pdf'); copyFileSync(fixture('photo.jpg'), f('photo.jpg')); await h.pick([f('photo.jpg')]); await page.click('.empty'); await run(); await expect(outcome()).toContainText('1 file created');
  await go(h, '/tool/compress'); await h.pick([f('photo.pdf')]); await page.click('.empty'); await page.click('text=Smallest file'); await run();
  await expect(outcome()).toContainText(/\d+% smaller/); await expect(outcome()).toContainText('→'); expect(existsSync(f('photo - compressed.pdf'))).toBe(true);
});
