import { spawnSync } from 'node:child_process';
import { statSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { randomBytes } from 'node:crypto';
import { expect, test } from '@playwright/test';
import sharp from 'sharp';
import { PDFDocument } from '@cantoo/pdf-lib';
import { exe, start, windows, type Release } from './release';

const MB = 1024 ** 2;
function memory(): number {
  const home = path.dirname(exe);
  if (windows) return Number(spawnSync('powershell', ['-NoProfile', '-Command', `(Get-Process | Where-Object { $_.Path -like '${home}*' } | Measure-Object WorkingSet64 -Sum).Sum`], { encoding: 'utf8' }).stdout);
  return spawnSync('ps', ['-eo', 'rss=,args='], { encoding: 'utf8' }).stdout.split('\n').filter((l) => l.includes(home)).reduce((n, l) => n + parseInt(l, 10) * 1024, 0);
}
/** Memory of Docly and all its helpers, and the longest time the window did not react, while something runs. */
async function watch(d: Release, name: string, work: () => Promise<unknown>) {
  await d.page.evaluate(() => { const w = window as unknown as { gap: number; on: boolean }; w.gap = 0; w.on = true; let last = performance.now(); const tick = () => { const n = performance.now(); w.gap = Math.max(w.gap, n - last); last = n; if (w.on) setTimeout(tick, 16); }; tick(); });
  let peak = 0, on = true; const t = Date.now();
  const poll = (async () => { while (on) { const m = memory(); peak = Math.max(peak, m); await new Promise((r) => setTimeout(r, 1500)); } })();
  await work(); const seconds = (Date.now() - t) / 1000; on = false; await poll;
  const gap = await d.page.evaluate(() => { const w = window as unknown as { gap: number; on: boolean }; w.on = false; return Math.round(w.gap); });
  console.log(`${name}: ${seconds.toFixed(1)} s, peak memory ${Math.round(peak / MB)} MB, longest pause ${gap} ms`);
  return { peak, gap };
}
test('large files: 300 MB PDF and 60 large photos', async () => {
  const d = await start(); const { page } = d; const done = page.locator('.outcome');
  try {
    const noise = sharp(randomBytes(1000 * 750 * 3), { raw: { width: 1000, height: 750, channels: 3 } }).resize(4000, 3000, { kernel: 'nearest' });
    const jpg = await noise.jpeg({ quality: 92 }).toBuffer(); const photos: string[] = [];
    for (let i = 0; i < 60; i++) { photos.push(path.join(d.dir, `photo ${i}.jpg`)); writeFileSync(photos[i], jpg); }
    const doc = await PDFDocument.create(); const count = Math.ceil((300 * MB) / jpg.length);
    for (let i = 0; i < count; i++) { const img = await doc.embedJpg(Buffer.concat([jpg, Buffer.from([i])])); doc.addPage([800, 600]).drawImage(img, { width: 800, height: 600 }); }
    const big = path.join(d.dir, 'big.pdf'); writeFileSync(big, await doc.save()); console.log(`big.pdf: ${Math.round(statSync(big).size / MB)} MB, ${count} pages; photos: ${Math.round((jpg.length * 60) / MB)} MB`);
    const limits = (r: { peak: number; gap: number }) => { expect(r.gap).toBeLessThan(5000); expect(r.peak).toBeLessThan(4096 * MB); };
    await d.go('/editor'); limits(await watch(d, 'open in editor', async () => { await d.drop('.empty', [big]); await expect(page.locator('.cell')).toHaveCount(count); await page.waitForFunction(() => document.querySelector<HTMLImageElement>('.cell img')!.naturalWidth > 0, undefined, { timeout: 300_000 }); }));
    for (const [tool, files] of [['compress', [big]], ['rotate', [big]], ['images-to-pdf', photos]] as const) {
      await d.go(`/tool/${tool}`); limits(await watch(d, tool, async () => { await d.drop('.files', [...files]); await d.run(); await expect(done).toBeVisible(); })); console.log('  ', (await done.innerText()).replace(/\s+/g, ' '));
      await expect(done).not.toHaveClass(/bad/);
    }
  } finally { await d.close(); }
});
