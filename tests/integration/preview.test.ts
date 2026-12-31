import path from 'node:path';
import { randomBytes } from 'node:crypto';
import { writeFile } from 'node:fs/promises';
import { PDFDocument } from '@cantoo/pdf-lib';
import sharp from 'sharp';
import { expect, test } from 'vitest';
import { preview } from '../../electron/engine/preview';
import { workspace } from '../helpers';

const ws = workspace();
test('thumbnails arrive one by one instead of all at the end', async () => {
  const jpg = await sharp(randomBytes(500 * 400 * 3), { raw: { width: 500, height: 400, channels: 3 } }).resize(2500, 2000, { kernel: 'nearest' }).jpeg().toBuffer();
  const doc = await PDFDocument.create();
  const image = await doc.embedJpg(jpg);
  for (let i = 0; i < 12; i++) doc.addPage([500, 400]).drawImage(image, { width: 500, height: 400 });
  const file = path.join(ws.dir, 'photos.pdf');
  await writeFile(file, await doc.save());
  const { docId } = await preview.open(file);
  await preview.page(docId, 0, 100); // Warm up, so only the order is measured.
  const start = performance.now();
  const done: { i: number; at: number }[] = [];
  await Promise.all(Array.from({ length: 12 }, async (_, i) => { await preview.page(docId, i, 200); done.push({ i, at: performance.now() - start }); }));
  expect(done.map((d) => d.i)).toEqual([...Array(12).keys()]);
  expect(done[0].at).toBeLessThan(done[11].at / 3);
});
test('a page that fails does not hold up the ones after it', async () => {
  await expect(preview.page('unknown', 0, 100)).rejects.toThrow('no longer open');
  const { docId } = await preview.open(path.join(ws.dir, 'photos.pdf'));
  expect((await sharp(await preview.page(docId, 1, 120)).metadata()).width).toBe(120);
});
