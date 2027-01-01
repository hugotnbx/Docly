import path from 'node:path';
import { expect, test } from '@playwright/test';
import { fixture, launch, type Harness } from './app';
import { dropFiles, go, makePdf } from './util';

let h: Harness;
test.beforeAll(async () => { h = await launch(); });
test.afterAll(async () => { const { errors } = h; await h.close(); expect(errors).toEqual([]); });

test('navigation reaches every section and shows the logo', async () => {
  const { page } = h;
  await expect(page).toHaveTitle('Docly');
  for (const [nav, title] of [['Convert', 'Convert'], ['Organize PDF', 'Organize PDF'], ['Annotate', 'Annotate PDF'], ['Sign', 'Sign PDF'], ['Optimize', 'Compress PDF'], ['More tools', 'More tools'], ['Activity', 'Activity'], ['Settings', 'Settings'], ['Home', 'Drop files to get started']]) {
    await page.click(`nav >> text="${nav}"`); await expect(page.locator('h1')).toHaveText(title); await expect(page.locator('nav a.on')).toContainText(nav);
  }
  const sizes = await page.$$eval('img[src^="logo"]', (l) => l.map((i) => [(i as HTMLImageElement).naturalWidth, (i as HTMLImageElement).width / (i as HTMLImageElement).height]));
  expect(sizes).toEqual([[64, 1], [320, 1]]);
});
test('every tool card opens its tool', async () => {
  for (const c of ['convert', 'organize', 'tools']) {
    await go(h, `/category/${c}`);
    const names = await h.page.locator('.tool-card h3').allTextContents(); expect(names.length).toBeGreaterThan(3);
    for (const n of names) { await go(h, `/category/${c}`); await h.page.locator('.tool-card', { has: h.page.getByRole('heading', { name: n, exact: true }) }).click(); await expect(h.page.locator('h1')).toHaveText(n); }
  }
});
test('dropping on Home suggests tools and hands the files over', async () => {
  const { page } = h; await go(h, '/');
  await dropFiles(page, '.hero', [fixture('quad.jpg')], true); await expect(page.locator('.hero')).toHaveClass(/drop-over/);
  const a = await makePdf(path.join(h.dir, 'a.pdf'), 'A', 2), b = await makePdf(path.join(h.dir, 'b.pdf'), 'B', 1);
  await dropFiles(page, '.hero', [a, b]);
  await expect(page.locator('.chosen h2')).toHaveText('2 files'); await page.click('.suggest >> text=Merge PDFs');
  await expect(page.locator('li')).toHaveCount(2); await expect(page.locator('li').first()).toContainText('2 pages');
  await page.click('text="Clear"');
});
test('text of the interface can be selected; buttons are not in the way', async () => {
  const { page } = h; await go(h, '/settings');
  const b = (await page.locator('h1').boundingBox())!; await page.mouse.move(b.x + 1, b.y + b.height / 2); await page.mouse.down(); await page.mouse.move(b.x + 200, b.y + b.height / 2, { steps: 5 }); await page.mouse.up();
  // Copying itself is tested in annotate.e2e.ts only: tests that run side by side share one clipboard.
  expect((await page.evaluate(() => getSelection()!.toString())).trim()).toBe('Settings');
  expect(await page.evaluate(() => ['nav a', 'button'].map((q) => getComputedStyle(document.querySelector(q)!).userSelect))).toEqual(['none', 'none']);
});
test('refuses files a tool cannot use', async () => {
  const { page } = h; await go(h, '/tool/merge');
  await dropFiles(page, '.files', [fixture('quad.jpg')]); await expect(page.locator('.toast')).toContainText('quad.jpg'); await expect(page.locator('li')).toHaveCount(0);
  await dropFiles(page, '.files', [fixture('empty.pdf')]); await expect(page.locator('.toast').last()).toContainText('empty');
  await dropFiles(page, '.files', [fixture('fake.pdf')]); await expect(page.locator('li')).toContainText('not a PDF'); await expect(page.locator('aside footer .btn')).toBeDisabled();
});
test('themes change every surface and settings survive a restart', async () => {
  const { page } = h; await go(h, '/settings');
  const colors = () => page.evaluate(() => [document.body, document.querySelector('.card')!].map((e) => getComputedStyle(e).color + getComputedStyle(e).backgroundColor).join());
  await page.click('text="Light"'); await expect(page.locator('html')).toHaveAttribute('data-theme', 'light'); const light = await colors();
  await page.click('text="Dark"'); await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark'); expect(await colors()).not.toBe(light);
  await page.selectOption('[aria-label="Default page size"]', 'letter'); await page.selectOption('[aria-label="Default resolution"]', '300'); await page.click('text="Smallest"');
  await h.pickFolder(h.dir); await page.click('text="One folder"'); await expect(page.locator('.row p').filter({ hasText: h.dir })).toBeVisible();
  await h.restart();
  await expect(h.page.locator('html')).toHaveAttribute('data-theme', 'dark');
  expect(await h.page.evaluate(() => window.docly.getSettings())).toMatchObject({ theme: 'dark', pageSize: 'letter', dpi: 300, compression: 'strong', outputMode: 'folder', outputFolder: h.dir });
  await go(h, '/tool/images-to-pdf'); await expect(h.page.locator('#size')).toHaveValue('letter');
  await go(h, '/tool/compress'); await expect(h.page.locator('.level.on')).toContainText('Smallest file');
});
test('a page cannot read files that were never chosen, and has no network', async () => {
  const r = await h.page.evaluate(async (p) => {
    const open = await window.docly.openPdf(p); const submit = await window.docly.submit([{ operation: 'pdf-to-text', inputs: [{ path: p }], options: { pages: '' } }]).then(() => 'ok', () => 'blocked');
    const net = await fetch('https://example.com').then(() => 'ok', () => 'blocked'); const image = await window.docly.submit([{ operation: 'annotate', inputs: [], options: { items: [{ kind: 'image', page: 1, x: 0, y: 0, width: 9, height: 9, path: p }] } }]).then(() => 'ok', () => 'blocked');
    return { open: open.ok, submit, image, net, node: typeof (window as any).require };
  }, path.join(h.dir, 'never-chosen.pdf'));
  expect(r).toEqual({ open: false, submit: 'blocked', image: 'blocked', net: 'blocked', node: 'undefined' });
  h.errors.length = 0; // The blocked request is reported in the console on purpose.
});
test('the interface comes back after a crash', async () => {
  const own = await launch();
  try {
    await own.app.evaluate(({ BrowserWindow }) => new Promise<void>((done) => { const w = BrowserWindow.getAllWindows()[0].webContents; w.once('did-finish-load', () => done()); w.forcefullyCrashRenderer(); }));
    expect(await own.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].webContents.executeJavaScript(`new Promise((r) => { const t = setInterval(() => { const h = document.querySelector('h1'); if (h) { clearInterval(t); r(h.textContent); } }, 50); })`))).toBe('Drop files to get started');
  } finally { await own.close(); }
});
test('window uses the Docly title, icon and minimum size', async () => {
  const w = await h.app.evaluate(({ BrowserWindow, app }) => { const b = BrowserWindow.getAllWindows()[0]; return { title: b.getTitle(), min: b.getMinimumSize(), name: app.getName() }; });
  expect(w).toEqual({ title: 'Docly', min: [900, 600], name: 'Docly' });
  await h.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(900, 600));
  for (const r of ['/', '/category/organize', '/tool/images-to-pdf', '/settings']) { await go(h, r); await h.page.waitForTimeout(150); expect(await h.page.evaluate(() => [...document.querySelectorAll('main *')].filter((e) => e.scrollWidth > e.clientWidth + 1 && getComputedStyle(e).overflowX === 'auto').length), r).toBe(0); }
});
