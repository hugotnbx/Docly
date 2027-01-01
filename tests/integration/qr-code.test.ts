import path from 'node:path';
import { writeFile } from 'node:fs/promises';
import sharp from 'sharp';
import { describe, expect, it } from 'vitest';
import type { QrContent, QrDesign, QrFormat } from '../../shared/contracts';
import { qrText } from '../../shared/qr';
import { makeLogo } from '../../electron/engine/operations/qr-code';
import { pdfium } from '../../electron/engine/tools/pdfium';
import { expectColor, expectError, fixture, imagePixel, read, run, workspace } from '../helpers';
import { scan } from '../scan';

const ws = workspace(), plain: QrDesign = { dark: '#000000', light: '#ffffff' };
const make = async (content: QrContent, design: QrDesign = plain, format: QrFormat = 'png', outputName = 'code') => (await run('qr-code', [], { content, design, format }, ws.out, { outputName })).outputs[0].path;
async function render(pdf: string): Promise<Buffer> {
  const d = (await pdfium()).open(pdf);
  try { const r = d.render(0, 700, 700); return await sharp(Buffer.from(r.data), { raw: { width: r.width, height: r.height, channels: 4 } }).png().toBuffer(); } finally { d.close(); }
}
const CONTENTS: QrContent[] = [
  { kind: 'link', url: 'https://example.com/a?b=c&d=é#top' }, { kind: 'text', text: 'Bonjour à tous ! 漢字 🎉\nSecond line' },
  { kind: 'wifi', network: 'Ma; box', password: 'p:a"ss\\', security: 'WPA', hidden: true },
  { kind: 'contact', firstName: 'Zoé', lastName: 'Martin', company: 'Atelier, Lune', phone: '+32 2 123 45 67', email: 'zoe@example.com', website: 'example.com' },
  { kind: 'email', to: 'a@example.com', subject: 'Hi', message: 'Line 1\nLine 2' }, { kind: 'phone', number: '+32 2 123 45 67' },
];

describe('QR codes', () => {
  it.each(CONTENTS.map((c) => [c.kind, c] as const))('%s: PNG, SVG and PDF say the same thing when scanned', async (kind, content) => {
    const text = qrText(content);
    const png = await make(content, plain, 'png', kind), { width, height } = await sharp(png).metadata();
    expect(path.basename(png)).toBe(`${kind}.png`); expect(width).toBe(height); expect(width!).toBeGreaterThan(1900);
    expect(await scan(png)).toBe(text);
    expect(await scan(await read(await make(content, plain, 'svg', kind)))).toBe(text);
    expect(await scan(await render(await make(content, plain, 'pdf', kind)))).toBe(text);
  });
  it('still scans with colours and a logo in the middle', async () => {
    const logo = await makeLogo(fixture('quad.jpg')), design = { dark: '#1a3a9c', light: '#fff3d6', logo }; expect(logo.startsWith('data:image/png;base64,')).toBe(true);
    for (const content of CONTENTS) {
      const png = await make(content, design); expect(await scan(png), content.kind).toBe(qrText(content)); expectColor(await imagePixel(png, 0.01, 0.01), [255, 243, 214], 3);
    }
    const files = await Promise.all((['png', 'pdf'] as const).map((f) => make(CONTENTS[0], design, f))), pdf = path.join(ws.dir, 'page.png'); await writeFile(pdf, await render(files[1]));
    expect(await scan(pdf)).toBe(qrText(CONTENTS[0]));
    // The logo itself, upright and in its own colours: the picture has a different colour in each corner.
    for (const [x, y] of [[0.47, 0.47], [0.53, 0.47], [0.47, 0.53], [0.53, 0.53]]) { const real = await imagePixel(fixture('quad.jpg'), x < 0.5 ? 0.25 : 0.75, y < 0.5 ? 0.25 : 0.75); expectColor(await imagePixel(files[0], x, y), real); expectColor(await imagePixel(pdf, x, y), real); }
  });
  it('a long text is still read', async () => { const text = 'Docly keeps everything on your own device. '.repeat(20); expect(await scan(await make({ kind: 'text', text }))).toBe(text); });
  it('explains what is wrong instead of making a code that does not work', async () => {
    const go = (content: QrContent, design = plain) => run('qr-code', [], { content, design, format: 'png' }, ws.out);
    await expectError(go({ kind: 'link', url: '' }), 'invalid-options'); await expectError(go({ kind: 'text', text: 'x'.repeat(4000) }), 'too-large');
    await expectError(go(CONTENTS[0], { dark: '"/><script>', light: '#ffffff' }), 'invalid-options'); await expectError(go(CONTENTS[0], { ...plain, logo: 'https://example.com/x.png' }), 'invalid-options');
    await expectError(makeLogo(fixture('fake.jpg')), 'corrupted');
  });
  it('needs a place to save to, and writes the exact file that was chosen', async () => {
    const options = { content: CONTENTS[0], design: plain, format: 'svg' as const }, file = path.join(ws.out, 'chosen.svg');
    await expectError(run('qr-code', [], options, ''), 'invalid-options');
    const r = await run('qr-code', [], options, '', { outputFile: file }); expect(r.outputs[0].path).toBe(file); expect(r.folder).toBe(ws.out); expect(ws.leftovers()).toEqual([]);
  });
});
