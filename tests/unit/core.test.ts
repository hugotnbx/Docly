import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { formatPageRange, parsePageRange } from '../../shared/page-range';
import { kindOf, extensionOf } from '../../shared/contracts';
import { safeName, baseName } from '../../electron/engine/core/output';
import { qpdfRange } from '../../electron/engine/core/pages';
import { toJobError } from '../../electron/engine/core/errors';
import { placeImage } from '../../electron/engine/operations/images-to-pdf';
import { decodeText } from '../../electron/engine/operations/office-to-pdf';
import { anchorPoint } from '../../electron/engine/operations/stamps';
import { unpredict } from '../../electron/engine/operations/compress';
import { buildLines, buildParagraphs, familyName, findGrids, readingOrder } from '../../electron/engine/layout/analyse';
import type { Char } from '../../electron/engine/tools/pdfium';

describe('page ranges', () => {
  it.each([['', [1, 2, 3, 4, 5]], ['2', [2]], ['1-3', [1, 2, 3]], ['1-2, 5', [1, 2, 5]], ['4-', [4, 5]], ['-2', [1, 2]], ['3-1', [3, 2, 1]], [' 1 ; 2 ', [1, 2]]])('parses %j', (t, e) => expect(parsePageRange(t, 5)).toEqual(e));
  it.each(['0', '6', '1-9', 'a', '1-2-3', '-', ',', '1.5'])('rejects %j', (t) => expect(() => parsePageRange(t, 5)).toThrow());
  it('formats back', () => expect(formatPageRange([1, 2, 3, 7, 9, 10])).toBe('1-3, 7, 9-10'));
  it('keeps order and repeats for qpdf', () => expect(qpdfRange([3, 1, 2, 2])).toBe('3,1-2,2'));
});
describe('names', () => {
  it.each([['a/b:c*?.x', 'a_b_c__.x'], ['CON', '_CON'], ['trailing. ', 'trailing'], ['Été 漢字', 'Été 漢字'], ['', '_']])('%j is safe as %j', (a, b) => expect(safeName(a)).toBe(b));
  it('limits length', () => expect(safeName('x'.repeat(400)).length).toBe(180));
  it('base name', () => expect(baseName(path.join('a b', 'my.file.v2.pdf'))).toBe('my.file.v2'));
  it('kinds', () => { expect(kindOf('A.PDF')).toBe('pdf'); expect(kindOf('a.HEIC')).toBe('image'); expect(kindOf('a.docx')).toBe('office'); expect(kindOf('a.exe')).toBe('unsupported'); expect(extensionOf('noext')).toBe(''); });
});
describe('errors', () => {
  it('maps system errors to readable messages', () => {
    expect(toJobError(Object.assign(new Error('x'), { code: 'ENOSPC' })).code).toBe('disk-full');
    expect(toJobError(Object.assign(new Error('x'), { code: 'EPERM' })).code).toBe('permission');
    const j = toJobError(new TypeError("Cannot read properties of undefined (reading 'x')"));
    expect(j.code).toBe('internal'); expect(j.message).not.toContain('undefined');
  });
});
describe('image placement', () => {
  const cell = { x: 10, y: 20, width: 100, height: 200 };
  it('contains', () => expect(placeImage({ width: 200, height: 100 }, cell, 'contain', 1)).toEqual({ x: 10, y: 95, width: 100, height: 50 }));
  it('covers', () => expect(placeImage({ width: 200, height: 100 }, cell, 'cover', 1)).toMatchObject({ width: 400, height: 200 }));
  it('keeps small originals', () => expect(placeImage({ width: 40, height: 40 }, cell, 'original', 0.75)).toMatchObject({ width: 30, height: 30 }));
});
describe('text decoding', () => {
  it('utf-8, ansi, utf-16', () => {
    expect(decodeText(Buffer.from('é漢'))).toBe('é漢');
    expect(decodeText(Buffer.from([0x64, 0xe9, 0x6a, 0xe0]))).toBe('déjà');
    expect(decodeText(Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from('hé', 'utf16le')]))).toBe('hé');
  });
});
describe('anchors', () => {
  const page = { width: 100, height: 200 }, box = { width: 20, height: 10 };
  it('positions', () => { expect(anchorPoint('top-right', page, box, 5)).toEqual({ x: 75, y: 185 }); expect(anchorPoint('bottom-center', page, box, 5)).toEqual({ x: 40, y: 5 }); expect(anchorPoint('center', page, box, 5)).toEqual({ x: 40, y: 95 }); });
});
describe('predictors', () => {
  it('undoes PNG up and sub', () => expect([...unpredict(Buffer.from([1, 5, 1, 1, 2, 1, 1, 1]), 15, 1, 3)]).toEqual([5, 6, 7, 6, 7, 8]));
  it('undoes TIFF', () => expect([...unpredict(Buffer.from([5, 1, 1]), 2, 1, 3)]).toEqual([5, 6, 7]));
});

function write(text: string, x: number, baseline: number, o: Partial<Char> = {}): Char[] {
  const size = o.size ?? 10;
  return [...text].map((t, i) => ({ text: t, x: x + i * size * 0.5, y: baseline - size * 0.8, w: size * 0.5, h: size, baseline, size, font: 'Arial', bold: false, italic: false, color: '000000', generated: false, ...o }));
}
const texts = (ps: { runs: { text: string }[] }[]) => ps.map((p) => p.runs.map((r) => r.text).join(''));
describe('layout analysis', () => {
  it('rebuilds words and joins wrapped lines', () => {
    const chars = [...write('This line is long enough to be', 50, 100), ...write('continued on the next line.', 50, 112), ...write('A new paragraph follows here.', 50, 140)];
    const lines = buildLines(chars);
    expect(lines).toHaveLength(3);
    expect(texts(buildParagraphs(lines, { left: 50, right: 200 }, [], 10))).toEqual(['This line is long enough to be continued on the next line.', 'A new paragraph follows here.']);
  });
  it('reads two columns one after the other', () => {
    const l = (n: number) => write(`left column text ${n}xxxxxxx`, 50, 100 + n * 12);
    const r = (n: number) => write(`right column text ${n}xxxxxx`, 300, 100 + n * 12);
    const lines = buildLines([0, 1, 2, 3, 4].flatMap((n) => [...l(n), ...r(n)]));
    const order = readingOrder(lines).flat().map((x) => x.text[0]);
    expect(order.join('')).toBe('lllllrrrrr');
  });
  it('detects bullets, bold runs and headings', () => {
    const p = buildParagraphs(buildLines([...write('Title', 50, 50, { size: 20 }), ...write('• item', 50, 100), ...write('plain ', 50, 130), ...write('bold', 80, 130, { bold: true })]), { left: 50, right: 300 }, [20], 10);
    expect(p[0].heading).toBe(1); expect(p[1].bullet).toBe(true); expect(texts(p)[1]).toBe('item');
    expect(p[2].runs.map((r) => [r.text.trim(), r.bold])).toEqual([['plain', false], ['bold', true]]);
  });
  it('finds a table grid', () => {
    const h = [10, 30, 50].map((y) => ({ x1: 0, x2: 100, y1: y, y2: y })); const v = [0, 50, 100].map((x) => ({ x1: x, x2: x, y1: 10, y2: 50 }));
    expect(findGrids([...h, ...v])).toEqual([{ xs: [0, 50, 100], ys: [10, 30, 50] }]);
    expect(findGrids([h[0]])).toEqual([]);
  });
  it('cleans font names', () => { expect(familyName('ABCDEF+TimesNewRomanPS-BoldMT')).toBe('Times New Roman'); expect(familyName('BAAAAA+Carlito-Bold')).toBe('Calibri'); expect(familyName('OpenSans-Regular')).toBe('Open Sans'); });
});
