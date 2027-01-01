import path from 'node:path';
import { mkdirSync, readFileSync, statSync } from 'node:fs';
import { expect, test } from '@playwright/test';
import sharp from 'sharp';
import type { Job, JobRequest } from '../../shared/contracts';
import { makePdf, pages } from '../e2e/util';
import { Device, adb, root } from './device';

/** Every tool once, with the web view and the memory of the device. How well each one works is tested in tests/mobile. */
const d = new Device(), tmp = path.join(root, 'tests/.tmp/android'), fixture = (n: string) => path.join(root, 'tests/fixtures', n);
test.beforeAll(async () => { mkdirSync(tmp, { recursive: true }); adb('install', '-r', path.join(root, 'dist/android/debug.apk')); await d.start(); });
test.afterAll(async () => { await d.close(); });

async function add(file: string): Promise<string> {
  await d.page.evaluate(() => { (window as unknown as { parts: string[] }).parts = []; });
  const data = readFileSync(file).toString('base64'); for (let i = 0; i < data.length; i += 4_000_000) await d.page.evaluate((s) => void (window as unknown as { parts: string[] }).parts.push(s), data.slice(i, i + 4_000_000));
  return d.page.evaluate(async (name) => { const bytes = Uint8Array.from(atob((window as unknown as { parts: string[] }).parts.join('')), (c) => c.charCodeAt(0)); return (await window.docly.registerDropped([new File([bytes], name, { lastModified: Date.now() })]))[0].path; }, path.basename(file));
}
async function job(operation: string, inputs: (string | { path: string; password: string })[], options: unknown): Promise<Job> {
  const request = { operation, inputs: inputs.map((i) => (typeof i === 'string' ? { path: i } : i)), options } as JobRequest;
  return d.page.evaluate((r) => new Promise<Job>((done) => { let id = ''; const all = new Map<string, Job>(), look = () => { const j = all.get(id); if (j && ['done', 'failed', 'cancelled'].includes(j.status)) { off(); done(j); } }; const off = window.docly.onJob((j) => { all.set(j.id, j); look(); }); void window.docly.submit([r]).then((s) => { id = typeof s[0] === 'string' ? s[0] : (s[0] as Job).id; look(); }); }), request);
}
async function good(...a: Parameters<typeof job>): Promise<string[]> { const j = await job(...a); expect(j.error, `${a[0]}: ${JSON.stringify(j.error)}`).toBeUndefined(); expect(j.status).toBe('done'); return j.result!.outputs.map((o) => o.path); }
const pull = (p: string) => d.pull(p.replace('/Download/Docly/', ''));

test('every tool works in the web view of the device', async () => {
  const doc = await add(await makePdf(path.join(tmp, 'tools.pdf'), 'W', 3)), pictures: string[] = []; for (const f of ['quad.heic', 'multipage.tiff', 'animated.gif', 'quad.webp', 'rotated-exif.jpg', 'quad.bmp', 'cmyk.jpg']) pictures.push(await add(fixture(f)));
  const [album] = await good('images-to-pdf', pictures, { pageSize: 'a4', orientation: 'auto', marginMm: 10, fit: 'contain', quality: 85, perPage: 1, gifFrames: 'first' }); expect((await pages(pull(album))).length).toBeGreaterThanOrEqual(7);
  const texts = async (p: string) => (await pages(pull(p))).map((x) => x.text);
  expect(await texts((await good('merge', [doc, album], {}))[0])).toContain('W3');
  expect(await good('split', [doc], { mode: 'single', ranges: [], every: 1 })).toHaveLength(3);
  expect(await good('pdf-to-images', [doc], { format: 'png', dpi: 150, quality: 85, pages: '', combine: false })).toHaveLength(3);
  expect(await texts((await good('compress', [album], { level: 'strong' }))[0])).toHaveLength((await pages(pull(album))).length);
  expect(await texts((await good('watermark', [doc], { type: 'text', text: 'Draft', imagePath: '', color: '#ff0000', opacity: 0.4, angle: 45, scale: 60, position: 'center', behind: false, pages: '' }))[0])).toHaveLength(3);
  expect((await texts((await good('page-numbers', [doc], { format: 'Page {n} of {total}', position: 'bottom-center', startAt: 1, skipFirst: false, fontSize: 10, marginMm: 10, color: '#333333' }))[0]))[1]).toContain('Page 2 of 3');
  expect((await texts((await good('header-footer', [doc], { header: ['Left', '', ''], footer: ['', '{page}/{total}', ''], fontSize: 9, marginMm: 10, color: '#333333' }))[0]))[0]).toContain('Left');
  expect((await pages(pull((await good('rotate', [doc], { mode: 'rotate', angle: 90, pages: '' }))[0])))[0].rotation).toBe(90);
  const [locked] = await good('protect', [doc], { openPassword: 'pâss', ownerPassword: '', allowPrint: true, allowCopy: true, allowEdit: true });
  expect((await job('unlock', [locked], {})).error?.code).toBe('password-required'); expect(await texts((await good('unlock', [{ path: locked, password: 'pâss' }], {}))[0])).toEqual(['W1', 'W2', 'W3']);
  await good('metadata', [doc], { values: { title: 'Title', author: '', subject: '', keywords: '' } });
  expect(readFileSync(pull((await good('pdf-to-text', [doc], { pages: '' }))[0]), 'utf8')).toContain('W2');
  expect(readFileSync(pull((await good('pdf-to-docx', [doc], { pages: '', includeImages: true }))[0])).subarray(0, 2).toString()).toBe('PK');
});
test('photos as large as phones take them (48 megapixels) fit in the memory', async () => {
  const big: string[] = []; for (const n of [1, 2]) { const file = path.join(tmp, `big-${n}.jpg`); await sharp({ create: { width: 2000, height: 1500, channels: 3, background: '#888', noise: { type: 'gaussian', mean: 128, sigma: 40 } } }).resize(8000, 6000).jpeg({ quality: 88 }).toFile(file); big.push(await add(file)); }
  const start = Date.now(), [out] = await good('images-to-pdf', big, { pageSize: 'a4', orientation: 'auto', marginMm: 0, fit: 'contain', quality: 85, perPage: 1, gifFrames: 'first' }); console.log(`2 × 48 MP: ${((Date.now() - start) / 1000).toFixed(1)} s, ${(statSync(pull(out)).size / 1048576).toFixed(1)} MB`);
  expect(await pages(pull(out))).toHaveLength(2); await good('compress', [out], { level: 'strong' });
});
