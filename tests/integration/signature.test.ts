import path from 'node:path';
import { beforeAll, describe, expect, it } from 'vitest';
import sharp from 'sharp';
import type { Annotation, SignatureArt } from '../../shared/contracts';
import { SIGNATURE_FONTS } from '../../shared/annotation-shapes';
import { makeSignature } from '../../electron/engine/signature';
import { pdfium } from '../../electron/engine/tools/pdfium';
import { expectError, makePdf, run, texts, workspace } from '../helpers';

const ws = workspace();
let doc: string;
beforeAll(async () => { doc = await makePdf(path.join(ws.dir, 'doc.pdf'), 'T', 2); });

const add = async (items: Annotation[], file = doc) => (await run('annotate', [file], { items }, ws.out)).outputs[0].path;
/** Area in points covered by pixels that differ from white, inside a part of the page. */
async function inked(file: string, page: number, [x, y, w, h]: number[]) {
  const d = (await pdfium()).open(file);
  try {
    const size = d.pageSize(page), K = 3, r = d.render(page, size.width * K, size.height * K);
    let [x0, y0, x1, y1, n] = [Infinity, Infinity, -1, -1, 0], color = [0, 0, 0], dark = 255;
    for (let py = Math.round(y * K); py < (y + h) * K; py++) for (let px = Math.round(x * K); px < (x + w) * K; px++) {
      const i = (py * r.width + px) * 4, light = Math.min(r.data[i], r.data[i + 1], r.data[i + 2]);
      if (light > 170) continue;
      n++; x0 = Math.min(x0, px); y0 = Math.min(y0, py); x1 = Math.max(x1, px); y1 = Math.max(y1, py);
      if (light < dark) { dark = light; color = [...r.data.subarray(i, i + 3)]; }
    }
    return { box: [x0, y0, x1 + 1, y1 + 1].map((v) => v / K), share: n / (w * h * K * K), color };
  } finally { d.close(); }
}
const near = (a: number[], b: number[], by = 1.2) => a.forEach((v, i) => expect(Math.abs(v - b[i]), `got ${a.map((n) => n.toFixed(1))}, expected ${b}`).toBeLessThanOrEqual(by));
const ink = (s: SignatureArt, x: number, y: number, width: number): Annotation => {
  if (s.kind !== 'ink') throw new Error('expected an outline');
  return { kind: 'ink', page: 1, x, y, width, height: (width * s.height) / s.width, path: s.path, size: [s.width, s.height], color: '#1a3a9c' };
};

describe('signatures', () => {
  it('turns a typed name into an outline in every style, exactly as large as its box', async () => {
    for (const font of Object.keys(SIGNATURE_FONTS)) {
      const s = await makeSignature({ text: 'Zoé Fjord', font }), item = ink(s, 40, 400, 180) as Extract<Annotation, { kind: 'ink' }>;
      const { box, color } = await inked(await add([item]), 0, [20, 380, 260, 180]);
      near(box, [40, 400, 220, 400 + item.height]);
      expect(color[2], font).toBeGreaterThan(color[0] + 60);
    }
  });
  it('refuses characters the style does not have, and an empty name', async () => {
    await expectError(makeSignature({ text: '山田', font: 'caveat' }), 'unsupported');
    await expectError(makeSignature({ text: '   ', font: 'caveat' }), 'invalid-options');
    await expectError(makeSignature({ text: 'A', font: '../x' }), 'invalid-options');
  });
  it('stretches an outline to its box and refuses anything that is not one', async () => {
    const square = { kind: 'ink', page: 2, x: 200, y: 300, width: 100, height: 50, path: 'M0 0L10 0L10 10L0 10Z', size: [10, 10] as [number, number], color: '#000000' } as const;
    near((await inked(await add([{ ...square }]), 1, [180, 260, 200, 120])).box, [200, 300, 300, 350], 0.5);
    expect((await texts(await add([{ ...square }])))[1]).toBe('T-2');
    for (const bad of [{ path: 'M0 0 (evil) Tj' }, { path: '' }, { size: [0, 10] as [number, number] }, { width: NaN }]) await expectError(add([{ ...square, ...bad }]), 'invalid-options');
  });
  it('takes a signature from a photo: uneven paper disappears, the ink stays', async () => {
    const photo = path.join(ws.dir, 'photo.jpg');
    // Paper that gets darker to one side, with a blue signature and some noise.
    await sharp(Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="1600" height="1000"><defs><linearGradient id="g" x2="1" y2="1"><stop stop-color="#f4f1e8"/><stop offset="1" stop-color="#8f8b84"/></linearGradient></defs><rect width="1600" height="1000" fill="url(#g)"/>
      <path d="M400 600C500 300 560 300 600 560S760 700 800 480S960 380 1000 560S1100 640 1200 420" fill="none" stroke="#1c2f8a" stroke-width="13" stroke-linecap="round"/></svg>`)).jpeg({ quality: 80 }).toFile(photo);
    const s = await makeSignature({ path: photo });
    if (s.kind !== 'picture') throw new Error('expected a picture');
    const { data, info } = await sharp(Buffer.from(s.image.split(',')[1], 'base64')).raw().toBuffer({ resolveWithObject: true });
    expect([info.width, info.height, info.channels]).toEqual([s.width, s.height, 4]);
    // Cut to the ink: 813 of 1600 pixels wide, scaled to 1400.
    expect(Math.abs(info.width - 711)).toBeLessThan(12);
    let solid = 0, clear = 0; for (let i = 3; i < data.length; i += 4) { if (data[i] > 200) solid++; if (data[i] < 10) clear++; }
    const all = data.length / 4; expect(solid / all).toBeGreaterThan(0.03); expect(clear / all).toBeGreaterThan(0.85); expect((solid + clear) / all).toBeGreaterThan(0.95);
    // On the page, the paper of the document shows through.
    const out = await add([{ kind: 'image', page: 1, x: 50, y: 400, width: 200, height: (200 * s.height) / s.width, path: s.image }]);
    const { share, color, box } = await inked(out, 0, [40, 390, 240, 150]);
    near(box, [50, 400, 250, 400 + (200 * s.height) / s.width], 2); expect(share).toBeLessThan(0.12); expect(color[2]).toBeGreaterThan(color[0] + 50);
  });
  it('says so when a picture has no signature', async () => {
    const blank = path.join(ws.dir, 'blank.png'); await sharp({ create: { width: 600, height: 400, channels: 3, background: '#eee8dd' } }).png().toFile(blank);
    await expectError(makeSignature({ path: blank }), 'unsupported');
  });
  it('keeps a picture that is already transparent', async () => {
    const file = path.join(ws.dir, 'clear.png'); await sharp(Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="400" height="200"><rect x="100" y="80" width="200" height="20" fill="#cc0000"/></svg>')).png().toFile(file);
    const s = await makeSignature({ path: file }); expect(s.kind).toBe('picture'); expect(s.width).toBeLessThan(208); expect(s.height).toBeLessThan(28);
  });
});
