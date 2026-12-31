import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { fixture, run, texts, workspace } from '../helpers';
import { pdfium } from '../../electron/engine/tools/pdfium';

const ws = workspace();
const O = { sheetPerPage: false, pdfA: false };
const convert = async (name: string, o = O) => (await run('office-to-pdf', [fixture(name)], o, ws.out)).outputs[0].path;

describe('documents to PDF', () => {
  it.each(['report.docx', 'report.doc', 'report.odt', 'report.rtf', 'Été & naïve – 漢字 (v1).docx'])('%s keeps text, table, image and pages', async (name) => {
    const file = await convert(name);
    expect(path.basename(file)).toMatch(new RegExp(`^${name.replace(/\.\w+$/, '').replace(/[()&]/g, '\\$&')}( \\(\\d+\\))?\\.pdf$`));
    const t = await texts(file);
    expect(t).toHaveLength(2);
    for (const s of ['Quarterly report', 'twelve percent', 'café and naïve', 'First point', 'North', '60%']) expect(t[0]).toContain(s);
    expect(t[1]).toContain('Second page');
    const doc = (await pdfium()).open(file);
    try { expect(doc.images(0).length).toBe(1); expect(doc.chars(0).find((c) => c.bold)).toBeTruthy(); } finally { doc.close(); }
  });
});
