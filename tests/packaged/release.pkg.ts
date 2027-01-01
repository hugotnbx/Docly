import { spawnSync } from 'node:child_process';
import { copyFileSync, existsSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { expect, test } from '@playwright/test';
import { listPackage } from '@electron/asar';
import sharp from 'sharp';
import { fixture, root } from '../e2e/app';
import { makePdf, pages } from '../e2e/util';
import { scan } from '../scan';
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
test('a QR code is made and kept in the packaged app', async () => {
  const d = await start(); const { page } = d;
  try {
    await d.go('/qr-code/new'); await page.getByLabel('Link', { exact: true }).click(); await page.keyboard.type('example.com/menu'); expect(await scan(await page.locator('aside app-qr-picture').screenshot())).toBe('https://example.com/menu');
    await page.getByRole('button', { name: 'Add to my codes' }).click(); await expect(page.locator('li.card')).toHaveCount(1); await page.reload(); await expect(page.locator('li.card')).toHaveCount(1); expect(d.log()).not.toMatch(/error/i);
  } finally { await d.close(); }
});
test('a logo is separated, recoloured and saved in the packaged app', async () => {
  const d = await start(); const { page } = d, logo = path.join(d.dir, 'sign.svg'), result = path.join(d.dir, 'sign - edited.png');
  try {
    writeFileSync(logo, '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 600 400"><rect width="600" height="400" fill="#ffffff"/><circle cx="150" cy="200" r="110" fill="#1d4ed8"/><rect x="330" y="120" width="120" height="100" fill="#dc2626"/></svg>');
    await d.go('/edit-logo'); await d.drop('.empty', [logo]); await expect(page.locator('.sheet .item')).toHaveCount(3); await page.getByLabel('Change #dc2626').fill('#16a34a'); await expect(page.locator('.sheet path[fill="#16a34a"]')).toHaveCount(1);
    // The Save dialog cannot be answered here, so the last step goes around the interface.
    await page.evaluate(async (p) => { const r = await window.docly.splitLogo(p, 3); if (!r.ok) throw new Error(r.error.message); const items = r.value.items.slice(1).map((i) => (i.fill.kind === 'solid' && i.fill.color === '#dc2626' ? { ...i, fill: { ...i.fill, color: '#16a34a' } } : i)); await window.docly.submit([{ operation: 'edit-logo', inputs: [{ path: p }], options: { logo: { ...r.value, items }, format: 'png', width: 600 } }]); }, logo);
    await expect.poll(() => existsSync(result), { timeout: 60_000 }).toBe(true);
    const { data, info } = await sharp(result).ensureAlpha().raw().toBuffer({ resolveWithObject: true }), px = (x: number, y: number) => [...data.subarray((Math.round(y * info.height) * info.width + Math.round(x * info.width)) * 4).subarray(0, 4)]; expect(px(0.65, 0.42)).toEqual([22, 163, 74, 255]); expect(px(0.25, 0.5)).toEqual([29, 78, 216, 255]); expect(px(0.02, 0.02)[3]).toBe(0); expect(d.log()).not.toMatch(/error/i);
  } finally { await d.close(); }
});
// The only test that uses the internet: the real model, from its real address, as a user downloads it.
test('the background of a photo is removed with the real model', async () => {
  const d = await start(); const { page } = d, photo = path.join(d.dir, 'ball.png'), result = path.join(d.dir, 'ball - no background.png');
  try {
    await sharp(Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="900"><defs><linearGradient id="g" x2="0" y2="1"><stop stop-color="#9ec3d8"/><stop offset="1" stop-color="#e6dfd0"/></linearGradient><radialGradient id="b" cx=".35" cy=".3"><stop stop-color="#ffd9c8"/><stop offset=".4" stop-color="#e2492f"/><stop offset="1" stop-color="#6d1208"/></radialGradient></defs><rect width="1200" height="900" fill="url(#g)"/><ellipse cx="610" cy="700" rx="230" ry="26" fill="#000" opacity=".25"/><circle cx="600" cy="450" r="250" fill="url(#b)"/></svg>')).png().toFile(photo);
    await d.go('/remove-background'); await page.getByRole('button', { name: 'Download', exact: true }).click(); await expect(page.locator('.empty')).toContainText('Drop photos here', { timeout: 900_000 });
    await d.drop('.empty', [photo]); await expect(page.locator('canvas')).toBeVisible();
    // Saved next to the photo: "Save as" would open a dialog of the system.
    await page.evaluate((p) => window.docly.submit([{ operation: 'remove-background', inputs: [{ path: p }], options: { strokes: [], crop: false, background: 'none', color: '#ffffff', imagePath: '', format: 'png' } }] as never), photo);
    await expect.poll(() => existsSync(result), { timeout: 300_000 }).toBe(true);
    const { data, info } = await sharp(result).raw().toBuffer({ resolveWithObject: true }), alpha = (x: number, y: number) => data[(y * info.width + x) * 4 + 3];
    expect([info.width, info.height, info.channels]).toEqual([1200, 900, 4]); for (const [x, y] of [[600, 450], [450, 350], [750, 550]]) expect(alpha(x, y)).toBeGreaterThan(240); for (const [x, y] of [[40, 40], [1160, 40], [40, 860], [1160, 860], [200, 450]]) expect(alpha(x, y)).toBeLessThan(15);
    expect(d.log()).not.toMatch(/error/i);
  } finally { await d.close(); }
});
test('the package holds only the app, and the AI runtime of this system', async () => {
  const resources = path.join(path.dirname(exe), 'resources'), bin = path.join(resources, 'app.asar.unpacked/node_modules/onnxruntime-node/bin'); test.skip(!existsSync(resources), 'An AppImage is a single file.');
  // No sources, and above all no signing key.
  const inside = listPackage(path.join(resources, 'app.asar'), { isPack: false }).map((f) => f.replaceAll('\\', '/')), tops = (at: string) => [...new Set(inside.filter((f) => f.startsWith(at) && f !== at).map((f) => f.slice(at.length).split('/')[0]))].filter(Boolean).sort();
  expect(tops('/')).toEqual(['dist', 'node_modules', 'package.json']); expect(tops('/dist/')).toEqual(['electron', 'ui']); expect(tops('/node_modules/')).not.toContain('global-agent'); expect(inside.filter((f) => /\.(p12|keystore)$|password\.txt$/.test(f))).toEqual([]);
  expect(readdirSync(resources).filter((f) => !['app.asar', 'app.asar.unpacked', 'vendor', 'fonts', 'THIRD_PARTY_NOTICES.txt', 'docly.ico', 'icons', 'package-type', 'app-update.yml', 'elevate.exe', 'apparmor-profile'].includes(f))).toEqual([]);
  const files = (readdirSync(bin, { recursive: true }) as string[]).map((f) => f.replaceAll('\\', '/')).filter((f) => statSync(path.join(bin, f)).isFile());
  expect(files.some((f) => f.endsWith('onnxruntime_binding.node'))).toBe(true); for (const f of files) { expect(f).toContain(windows ? 'win32/x64/' : 'linux/x64/'); expect(f).not.toMatch(/directml|dxcompiler|dxil|cuda|tensorrt/i); }
});
test('files given on the command line ("Open with") arrive in the app', async () => {
  const file = path.join(root, 'tests/.tmp', `open-with ${Date.now()}.pdf`); await makePdf(file, 'O', 2);
  const d = await start([file]);
  try { await expect(d.page.locator('main')).toContainText('open-with'); } finally { await d.close(); rmSync(file, { force: true }); }
});
