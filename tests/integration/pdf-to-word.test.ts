import { describe, expect, it } from 'vitest';
import { expectError, fixture, read, run, texts, workspace } from '../helpers';
import { pdfium } from '../../electron/engine/tools/pdfium';
import { unzipSync, strFromU8 } from 'fflate';

const ws = workspace();
const O = { sheetPerPage: false, pdfA: false };
const convert = async (name: string, o = O) => (await run('office-to-pdf', [fixture(name)], o, ws.out)).outputs[0].path;

describe('PDF to Word and text', () => {
  it('rebuilds headings, styles, lists, tables, images and pages', async () => {
    const pdf = await convert('report.docx');
    const r = await run('pdf-to-docx', [pdf], { pages: '', includeImages: true }, ws.out);
    const zip = unzipSync(await read(r.outputs[0].path));
    const xml = strFromU8(zip['word/document.xml']);
    const plain = xml.replace(/<\/w:p>/g, '\n').replace(/<[^>]+>/g, '');
    for (const s of ['Quarterly report', 'Revenue grew by twelve percent in the north region', 'café and naïve', 'First point', 'Closing words']) expect(plain).toContain(s);
    expect(xml).toMatch(/w:val="Heading1"/);
    expect(xml).toMatch(/<w:b\/>[\s\S]{0,300}twelve percent/);
    expect((xml.match(/<w:tr>|<w:tr /g) ?? []).length).toBe(3); expect((xml.match(/<w:tc>|<w:tc /g) ?? []).length).toBe(9);
    expect(xml).toContain('w:numPr'); expect(plain).not.toContain('•');
    expect(Object.keys(zip).some((n) => n.startsWith('word/media/'))).toBe(true);
    // Round trip through LibreOffice proves that a word processor can open it.
    const back = await run('office-to-pdf', [r.outputs[0].path], O, ws.out);
    const t = await texts(back.outputs[0].path);
    expect(t).toHaveLength(2); expect(t[0]).toContain('Quarterly report'); expect(t[1]).toContain('Second page');
  });
  it('keeps the columns of a table without borders', async () => {
    const pdf = await convert('sales.xlsx');
    const word = (await run('pdf-to-docx', [pdf], { pages: '', includeImages: true }, ws.out)).outputs[0].path;
    const back = (await run('office-to-pdf', [word], O, ws.out)).outputs[0].path;
    /** Right edge of each figure, by row, relative to the first letter of the page. */
    const edges = async (file: string) => {
      const doc = (await pdfium()).open(file);
      try {
        const chars = doc.chars(0).filter((c) => c.text.trim()); const left = Math.min(...chars.map((c) => c.x));
        const rows = new Map<number, typeof chars>();
        for (const c of chars) { const k = [...rows.keys()].find((b) => Math.abs(b - c.baseline) < 4) ?? c.baseline; rows.set(k, [...(rows.get(k) ?? []), c]); }
        return [...rows.values()].map((r) => { const s = r.sort((a, b) => a.x - b.x); return s.filter((c, i) => /\d/.test(c.text) && (!s[i + 1] || s[i + 1].x - (c.x + c.w) > 8)).map((c) => Math.round(c.x + c.w - left)); });
      } finally { doc.close(); }
    };
    const [before, after] = [await edges(pdf), await edges(back)];
    expect(before.map((r) => r.length)).toEqual([0, 3, 3, 2]); expect(after.map((r) => r.length)).toEqual([0, 3, 3, 2]);
    after.flat().forEach((x, i) => expect(Math.abs(x - before.flat()[i])).toBeLessThanOrEqual(3));
  });
  it('extracts text with accents', async () => {
    const pdf = await convert('report.docx');
    const r = await run('pdf-to-text', [pdf], { pages: '' }, ws.out);
    const t = (await read(r.outputs[0].path)).toString('utf8'); expect(t).toContain('café and naïve'); expect(t).toContain('Closing words');
  });
  it('explains that scans have no text', async () => {
    const scan = (await run('images-to-pdf', [fixture('quad.jpg')], { pageSize: 'fit', orientation: 'auto', fit: 'contain', marginMm: 0, quality: 80, perPage: 1, gifFrames: 'first' }, ws.out)).outputs[0].path;
    await expectError(run('pdf-to-docx', [scan], { pages: '', includeImages: true }, ws.out), 'no-text');
    await expectError(run('pdf-to-text', [scan], { pages: '' }, ws.out), 'no-text');
  });
});
