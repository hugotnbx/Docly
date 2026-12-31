import path from 'node:path';
import { writeFile } from 'node:fs/promises';
import { beforeAll, describe, expect, it } from 'vitest';
import { PDFDocument, degrees, rgb } from '@cantoo/pdf-lib';
import type { Annotation, Point, TextRun, TextStyle } from '../../shared/contracts';
import { FONTS } from '../../shared/annotation-shapes';
import { preview } from '../../electron/engine/preview';
import { pdfium } from '../../electron/engine/tools/pdfium';
import { expectColor, expectError, fixture, inspect, makePdf, pixel, run, texts, workspace } from '../helpers';

const ws = workspace();
const WHITE = [255, 255, 255], RED = [255, 0, 0];
let doc: string;
beforeAll(async () => { doc = await makePdf(path.join(ws.dir, 'doc.pdf'), 'T', 3); });

const text = ({ page = 1, x = 150, y = 400, lines = ['Hello'], ...style }: { page?: number; x?: number; y?: number; lines?: string[] } & Partial<TextStyle> = {}): Annotation =>
  ({ kind: 'text', page, x, y, lines: lines.map((t) => [run1(t, style)]) });
const run1 = (t: string, style: Partial<TextStyle> = {}): TextRun => ({ text: t, font: 'sans', size: 20, bold: false, italic: false, color: '#ff0000', ...style });
const draw = (patch: object = {}): Annotation => ({ kind: 'draw', page: 1, shape: 'pen', points: [[200, 100], [300, 100]] as Point[], color: '#ff0000', width: 10, ...patch }) as Annotation;
const add = async (file: string, items: Annotation[]) => (await run('annotate', [file], { items }, ws.out)).outputs[0].path;

/** Area covered by reddish pixels, in points from the top left of the displayed page. */
async function redBox(file: string, page = 0) {
  const d = (await pdfium()).open(file);
  try {
    const size = d.pageSize(page), K = 3, r = d.render(page, size.width * K, size.height * K);
    let [x0, y0, x1, y1] = [Infinity, Infinity, -1, -1];
    for (let y = 0; y < r.height; y++) for (let x = 0; x < r.width; x++) {
      const i = (y * r.width + x) * 4;
      if (r.data[i] > 200 && r.data[i + 1] < 120 && r.data[i + 2] < 120) { x0 = Math.min(x0, x); y0 = Math.min(y0, y); x1 = Math.max(x1, x); y1 = Math.max(y1, y); }
    }
    return [x0, y0, x1 + 1, y1 + 1].map((n) => n / K);
  } finally { d.close(); }
}
const near = (actual: number[], expected: number[], tolerance = 0.7) => actual.forEach((v, i) => expect(Math.abs(v - expected[i]), `got ${actual.map((n) => n.toFixed(1))}, expected ${expected}`).toBeLessThanOrEqual(tolerance));

describe('annotate', () => {
  it('writes real text at the chosen place and keeps the original text', async () => {
    const out = await add(doc, [text({ lines: ['Hello office', 'Élan Ж Ω'] }), text({ page: 3, lines: ['Third'], font: 'serif', bold: true, italic: true })]);
    const [a, b, c] = await texts(out);
    for (const t of ['T-1', 'Hello office', 'Élan Ж Ω']) expect(a).toContain(t);
    expect(b).toBe('T-2'); expect(c).toContain('Third');
    // A capital H starts on the left edge and stands on the baseline.
    const [x, y, , bottom] = await redBox(await add(await makePdf(path.join(ws.dir, 'blue.pdf'), '', 3), [text({ page: 3, lines: ['H'], size: 100, x: 100, y: 200 })]), 2);
    near([x, y, bottom], [107.9, 224.2, 293], 1);
  });
  it('offers fonts that all exist and can be written', async () => {
    for (const bold of [false, true]) {
      const items = Object.keys(FONTS).map((font, i) => text({ font, bold, italic: bold, size: 14, y: 20 + i * 30, lines: [`Déjà vu ${font}`] }));
      const [t] = await texts(await add(doc, items)); for (const font of Object.keys(FONTS)) expect(t).toContain(`Déjà vu ${font}`);
    }
    await expectError(add(doc, [text({ font: '../secret' })]), 'invalid-options');
  });
  it('mixes styles in a line on one baseline', async () => {
    const blank = await makePdf(path.join(ws.dir, 'mix.pdf'), '', 3);
    const line = [run1('H', { size: 60, color: '#ff0000' }), run1('H', { size: 20, font: 'serif', color: '#0000ff' })];
    const d = (await pdfium()).open(await add(blank, [{ kind: 'text', page: 3, x: 100, y: 200, lines: [line, [run1('')], [run1('x')]] }]));
    const [big, small, next] = d.chars(2).filter((c) => /\S/.test(c.text) && c.y > 150).slice(-3); d.close();
    near([big.baseline, small.baseline, next.baseline], [255.8, 255.8, 314.6]); near([big.x, small.x], [100, 143.3], 1); expect([big.color, small.color]).toEqual(['ff0000', '0000ff']);
  });
  it('gives the text of a page for selecting, unless the author forbids copying', async () => {
    const info = await preview.open(await add(doc, [text({ x: 50, y: 100, lines: ['First line', 'Second'] })]));
    const { lines } = await preview.text(info.docId, 0); const first = lines.find((l) => l.chars.join('') === 'First line')!;
    expect(lines.map((l) => l.chars.join('').trim())).toEqual(['T-1', 'First line', 'Second']); near([first.x, first.edges.at(-1)!], [50, 125.6], 0.7); expect(first.y).toBeGreaterThan(97); expect(first.y + first.height).toBeLessThan(127);
    const locked = (await run('protect', [doc], { openPassword: 'pw', ownerPassword: 'boss', allowPrint: true, allowCopy: false, allowEdit: true }, ws.out)).outputs[0].path;
    expect(await preview.text((await preview.open(locked, 'pw')).docId, 0)).toEqual({ allowed: false, lines: [] });
    expect((await preview.text((await preview.open(locked, 'boss')).docId, 0)).lines).toHaveLength(1);
  });
  it('draws strokes, shapes and arrows exactly where they were made', async () => {
    const blank = await makePdf(path.join(ws.dir, 'plain.pdf'), '', 3);
    const box = async (patch: object) => redBox(await add(blank, [draw({ page: 3, ...patch })]), 2);
    near(await box({}), [195, 95, 305, 105]);
    near(await box({ shape: 'rectangle', points: [[350, 300], [200, 150]], width: 4 }), [198, 148, 352, 302]);
    near(await box({ shape: 'ellipse', points: [[150, 200], [250, 260]], width: 2 }), [149, 199, 251, 261]);
    near(await box({ shape: 'line', points: [[120, 300], [120, 500]], width: 6 }), [117, 297, 123, 503]);
    near(await box({ points: [[200, 200]] }), [195, 195, 205, 205]);
    const [x0, , x1] = await box({ shape: 'arrow', points: [[150, 300], [300, 300]], width: 3 }); near([x0, x1], [148.5, 301.5]);
  });
  it('places things as displayed on turned pages', async () => {
    const plain = await makePdf(path.join(ws.dir, 'turn.pdf'), '', 3);
    for (const angle of [90, 180, 270] as const) {
      const turned = (await run('rotate', [plain], { mode: 'rotate', angle, pages: '' }, ws.out)).outputs[0].path;
      near(await redBox(await add(turned, [draw({ page: 2, points: [[150, 220], [260, 220]] })]), 1), [145, 215, 265, 225]);
    }
  });
  it('allows for a print margin and a page that does not start at zero', async () => {
    const d = await PDFDocument.create();
    for (const turn of [0, 90]) { const p = d.addPage([400, 600]); p.setMediaBox(-50, 30, 400, 600); p.setTrimBox(-20, 80, 330, 500); p.drawRectangle({ x: 0, y: 100, width: 5, height: 5, color: rgb(0, 0, 1) }); p.setRotation(degrees(turn)); }
    const file = path.join(ws.dir, 'trim.pdf'); await writeFile(file, await d.save());
    const r = await run('annotate', [file], { items: [draw({ points: [[150, 200], [250, 200]] }), draw({ page: 2, points: [[150, 200], [250, 200]] })] }, ws.out);
    for (const p of [0, 1]) near(await redBox(r.outputs[0].path, p), [145, 195, 255, 205]);
    expect(r.notes).toEqual([]);
    expect((await run('annotate', [file], { items: [draw({ points: [[5, 5], [20, 5]] })] }, ws.out)).notes.join()).toContain('print margin');
  });
  it('adds pictures with transparency and the right way up', async () => {
    const at = { kind: 'image', page: 1, x: 200, y: 50, width: 100, height: 100 } as const;
    const quad = await add(doc, [{ ...at, path: fixture('quad.jpg') }]), plain = await add(doc, [{ ...at, path: fixture('quad.png') }]);
    for (const [x, y] of [[225, 75], [275, 75], [225, 125], [275, 125]]) { const c = await pixel(quad, 0, x / 400, y / 600); expectColor(c, await pixel(plain, 0, x / 400, y / 600)); expect(Math.max(...WHITE.map((v, i) => Math.abs(v - c[i])))).toBeGreaterThan(60); }
    expectColor(await pixel(quad, 0, 195 / 400, 75 / 600), WHITE); expectColor(await pixel(quad, 0, 305 / 400, 145 / 600), WHITE);
    for (const name of ['quad.heic', 'alpha.png', 'rotated-exif.jpg']) expect((await inspect(await add(doc, [{ ...at, path: fixture(name) }]))).length).toBe(3);
  });
  it('lets the text show through the highlighter', async () => {
    const out = await add(doc, [draw({ shape: 'highlighter', color: '#ffee00', width: 30, points: [[110, 292], [240, 292]] })]);
    const d = (await pdfium()).open(out); const r = d.render(0, 1200, 1800); d.close();
    let dark = 0, yellow = 0;
    for (let y = 840; y < 910; y++) for (let x = 340; x < 700; x++) { const i = (y * 1200 + x) * 4; if (r.data[i] < 40) dark++; if (r.data[i] > 240 && r.data[i + 2] < 20) yellow++; }
    expect(dark).toBeGreaterThan(500); expect(yellow).toBeGreaterThan(5000);
  });
  it('leaves other pages untouched and works on protected files', async () => {
    const locked = (await run('protect', [doc], { openPassword: 'pw', ownerPassword: '', allowPrint: true, allowCopy: true, allowEdit: true }, ws.out)).outputs[0].path;
    const r = await run('annotate', [{ path: locked, password: 'pw' }], { items: [text({ page: 2 })] }, ws.out);
    expect((await texts(r.outputs[0].path)).map((t) => t.includes('Hello'))).toEqual([false, true, false]); expect(r.notes.join()).toContain('not password-protected');
    const d = await PDFDocument.load(await (await import('node:fs/promises')).readFile(await add(doc, [text({ page: 2 })])));
    expect(d.getPages().map((p) => p.node.Resources()?.toString().includes('/Fx') ?? false)).toEqual([false, true, false]);
  });
  it('explains what is wrong with unusable input', async () => {
    await expectError(add(doc, []), 'invalid-options');
    await expectError(add(doc, [text({ page: 9 })]), 'invalid-range');
    await expectError(add(doc, [text({ x: NaN })]), 'invalid-options');
    await expectError(add(doc, [text({ color: 'red' })]), 'invalid-options');
    await expectError(add(doc, [text({ lines: ['漢字'] })]), 'unsupported');
    expect(ws.leftovers()).toEqual([]);
    expectColor(await pixel(await add(doc, [draw()]), 0, 0.6, 100 / 600), RED);
  });
});
