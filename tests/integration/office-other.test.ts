import { describe, expect, it } from 'vitest';
import { expectError, fixture, inspect, read, run, texts, workspace } from '../helpers';

const ws = workspace();
const O = { sheetPerPage: false, pdfA: false };
const convert = async (name: string, o = O) => (await run('office-to-pdf', [fixture(name)], o, ws.out)).outputs[0].path;

describe('slides, sheets and text to PDF', () => {
  it.each(['slides.pptx', 'slides.ppt', 'slides.odp'])('%s', async (name) => {
    const p = await inspect(await convert(name));
    expect(p).toHaveLength(2); expect(p[0].text).toContain('Docly slides'); expect(p[1].text).toContain('Closing slide body'); expect(p[0].width).toBeGreaterThan(p[0].height);
  });
  it.each(['sales.xlsx', 'sales.xls', 'sales.ods'])('%s calculates and prints every sheet', async (name) => {
    const t = (await texts(await convert(name, { ...O, sheetPerPage: true })));
    expect(t).toHaveLength(2); expect(t[0]).toContain('January'); expect(t[0]).toContain('75'); expect(t[1]).toContain('Second sheet');
  });
  it('text in UTF-8 and ANSI, CSV with semicolons', async () => {
    expect((await texts(await convert('notes-utf8.txt')))[0]).toContain('é è ü ñ');
    expect((await texts(await convert('notes-ansi.txt')))[0]).toContain('français : déjà vu');
    const csv = (await texts(await convert('data.csv')))[0]; expect(csv).toContain('Liège'); expect(csv).not.toContain(';');
  });
  it('writes PDF/A', async () => { expect((await read(await convert('report.docx', { ...O, pdfA: true }))).toString('latin1')).toContain('pdfaid'); });
  it('refuses garbage instead of printing it', async () => {
    await expectError(convert('fake.docx'), 'corrupted'); await expectError(convert('truncated.docx'), 'corrupted'); await expectError(convert('empty.docx'), 'empty');
  });
  it('cancels a running conversion', async () => {
    const c = new AbortController();
    await expectError(run('office-to-pdf', [fixture('report.docx')], O, ws.out, {}, c.signal, (f) => { if (f >= 0.3) setTimeout(() => c.abort(), 300); }), 'cancelled');
    expect(ws.leftovers()).toEqual([]);
  });
});

