import { spawnSync } from 'node:child_process';
import { copyFileSync, readFileSync, readdirSync, rmSync, statSync } from 'node:fs';
import path from 'node:path';
import { expect, test } from '@playwright/test';
import sharp from 'sharp';
import { fixture, root } from '../e2e/app';
import { makePdf, pages } from '../e2e/util';
import { exe, start, windows } from './release';

const ps = (command: string) => spawnSync('powershell', ['-NoProfile', '-Command', command], { cwd: root, encoding: 'utf8' }).stdout.trim();

test('Docly.exe carries the Docly name, version and icon', async () => {
  test.skip(!windows, 'Linux programs carry no such data; the desktop entry holds the name and icon.');
  const v = JSON.parse(ps(`(Get-Item '${exe}').VersionInfo | Select ProductName,FileDescription,CompanyName,LegalCopyright,ProductVersion,OriginalFilename | ConvertTo-Json`));
  expect(v.ProductName).toBe('Docly'); expect(v.FileDescription).toBe('Docly'); expect(v.CompanyName).toBe('Docly'); expect(v.ProductVersion).toContain(JSON.parse(readFileSync(path.join(root, 'package.json'), 'utf8')).version); expect(JSON.stringify(v)).not.toContain('Electron');
  // The icon Windows shows for the program must look like the official one.
  const shot = path.join(root, 'tests/.tmp/exe-icon.png');
  ps(`Add-Type -AssemblyName System.Drawing; [Drawing.Icon]::ExtractAssociatedIcon('${exe}').ToBitmap().Save('${shot}')`);
  const ico = readFileSync(path.join(root, 'resources/docly.ico')); // The 32 px entry is stored as PNG.
  const at = Array.from({ length: ico.readUInt16LE(4) }, (_, i) => 6 + i * 16).find((o) => ico[o] === 32)!;
  const official = ico.subarray(ico.readUInt32LE(at + 12), ico.readUInt32LE(at + 12) + ico.readUInt32LE(at + 8));
  const [a, b] = await Promise.all([shot, official].map((f) => sharp(f).ensureAlpha().raw().toBuffer()));
  expect(a.length).toBe(b.length);
  expect(a.reduce((n, x, i) => n + Math.abs(x - b[i]), 0) / a.length).toBeLessThan(6);
});
test('conversions work in the packaged app', async () => {
  const d = await start(); const { page } = d; const out = (n: string) => path.join(d.dir, n); const done = page.locator('.outcome');
  try {
    expect(await page.evaluate(() => [...document.images].map((i) => i.naturalWidth > 0))).toContain(true); expect(await page.title()).toBe('Docly');
    for (const n of ['report.docx', 'sales.xlsx', 'slides.pptx', 'quad.heic', 'photo.jpg']) copyFileSync(fixture(n), out(n));
    await d.go('/tool/office-to-pdf'); await d.drop('.files', ['report.docx', 'sales.xlsx', 'slides.pptx'].map(out)); await d.run(); await expect(done).toContainText('3 files created');
    expect((await pages(out('report.pdf'))).map((p) => p.text).join(' ').length).toBeGreaterThan(50);
    await d.go('/tool/images-to-pdf'); await d.drop('.files', ['quad.heic', 'photo.jpg'].map(out)); await d.run(); await expect(done).toContainText('1 file created');
    await d.go('/tool/pdf-to-docx'); await d.drop('.files', [out('report.pdf')]); await d.run(); await expect(done).toContainText('1 file created');
    await d.go('/tool/pdf-to-images'); await d.drop('.files', [out('report.pdf')]); await d.run(); await expect(done).toContainText('created');
    await d.go('/tool/pdf-to-text'); await d.drop('.files', [out('report.pdf')]); await d.run(); await expect(done).toContainText('1 file created');
    expect(readdirSync(d.dir).filter((f) => /\.(docx|txt)$/.test(f)).length).toBeGreaterThanOrEqual(3);
    expect(d.log()).not.toMatch(/error/i);
  } finally { await d.close(); }
});
test('PDF tools, editor, themes and closing work in the packaged app', async () => {
  const d = await start(); const { page } = d; const out = (n: string) => path.join(d.dir, n); const done = page.locator('.outcome');
  try {
    await makePdf(out('a.pdf'), 'A', 3); await makePdf(out('b.pdf'), 'B', 2);
    await d.go('/tool/merge'); await d.drop('.files', [out('a.pdf'), out('b.pdf')]); await expect(page.locator('li').nth(1)).toContainText('2 pages'); await d.run(); await expect(done).toContainText('1 file created');
    expect((await pages(out('a - merged.pdf'))).map((p) => p.text)).toEqual(['A1', 'A2', 'A3', 'B1', 'B2']);
    await d.go('/tool/watermark'); await d.drop('.files', [out('a.pdf')]); await page.fill('#wm', 'DRAFT'); await d.run(); await expect(done).toContainText('1 file created'); expect((await pages(out('a - watermarked.pdf')))[0].text).toContain('DRAFT');
    await d.go('/tool/protect'); await d.drop('.files', [out('a.pdf')]); await page.locator('aside app-password input').first().fill('pässword'); await d.run(); await expect(done).toContainText('1 file created');
    expect(await pages(out('a - protected.pdf'), 'pässword')).toHaveLength(3); await expect(pages(out('a - protected.pdf'))).rejects.toThrow();
    await d.go('/editor'); await d.drop('.empty', [out('a.pdf')]); await expect(page.locator('.cell')).toHaveCount(3); await page.waitForFunction(() => [...document.querySelectorAll<HTMLImageElement>('.cell img')].every((i) => i.naturalWidth > 0));
    await d.go('/annotate'); await d.drop('.empty', [out('a.pdf')]); await expect(page.locator('.page')).toHaveCount(3); await page.waitForFunction(() => document.querySelector<HTMLImageElement>('.page img')!.naturalWidth > 0);
    expect(await page.evaluate(() => [...document.fonts].map((x) => x.status))).toEqual(Array(4).fill('loaded'));
    // Most fonts come with LibreOffice, the handwritten ones with Docly itself.
    await page.keyboard.press('t'); await page.click('[aria-label="Font"]'); await page.getByRole('menuitemradio', { name: /Caveat/ }).click(); await expect(page.locator('[aria-label="Font"]')).toHaveText('Caveat');
    await expect.poll(() => page.evaluate(() => [...document.fonts].filter((x) => x.status !== 'loaded').length)).toBe(0);
    const bg = () => page.evaluate(() => getComputedStyle(document.body).color);
    await page.evaluate(() => window.docly.setSettings({ theme: 'dark' })); await page.waitForTimeout(400); const dark = await bg(); await page.evaluate(() => window.docly.setSettings({ theme: 'light' })); await page.waitForTimeout(400); expect(await bg()).not.toBe(dark);
    expect(statSync(out('a.pdf')).size).toBeGreaterThan(0); expect(readdirSync(path.join(d.dir, 'profile/temp')).filter((f) => f !== 'office-profile')).toEqual([]);
    expect(d.log()).not.toMatch(/error/i);
  } finally { await d.close(); }
});
test('files given on the command line ("Open with") arrive in the app', async () => {
  const file = path.join(root, 'tests/.tmp', `open-with ${Date.now()}.pdf`); await makePdf(file, 'O', 2);
  const d = await start([file]);
  try { await expect(d.page.locator('main')).toContainText('open-with'); } finally { await d.close(); rmSync(file, { force: true }); }
});
