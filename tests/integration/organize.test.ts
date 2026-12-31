import { existsSync, readdirSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { beforeAll, describe, expect, it } from 'vitest';
import type { PageRef } from '../../shared/contracts';
import { COLORS, expectColor, expectError, fixture, inspect, makePdf, pixel, run, texts, workspace } from '../helpers';
import { qpdf } from '../../electron/engine/tools/qpdf';

const ws = workspace();
const p = (page: number, source = 0, rotate: 0 | 90 | 180 | 270 = 0): PageRef => ({ kind: 'page', source, page, rotate });
let a: string, b: string, one: string;
beforeAll(async () => {
  a = await makePdf(path.join(ws.dir, 'A é 漢 (1) & co.pdf'), 'A', 5);
  b = await makePdf(path.join(ws.dir, 'B.pdf'), 'B', 3, [300, 300]);
  one = await makePdf(path.join(ws.dir, 'one.pdf'), 'ONE', 1);
});

describe('merge', () => {
  it('keeps every page in order, with sizes', async () => {
    const r = await run('merge', [a, b, one], {}, ws.out);
    const pages = await inspect(r.outputs[0].path);
    expect(pages.map((x) => x.text)).toEqual(['A-1', 'A-2', 'A-3', 'A-4', 'A-5', 'B-1', 'B-2', 'B-3', 'ONE-1']);
    expect(pages[5].width).toBeCloseTo(300);
    expect(path.basename(r.outputs[0].path)).toBe('A é 漢 (1) & co - merged.pdf');
  });
  it('honours page selections and the same file twice', async () => {
    const r = await run('merge', [{ path: b, pages: '3,1' }, { path: a, pages: '2-3' }, { path: b, pages: '2' }], {}, ws.out);
    expect(await texts(r.outputs[0].path)).toEqual(['B-3', 'B-1', 'A-2', 'A-3', 'B-2']);
  });
  it('names the bad file', async () => {
    const e = await expectError(run('merge', [a, fixture('fake.pdf')], {}, ws.out), 'unsupported');
    expect(e.message).toContain('fake.pdf');
  });
  it('needs two files', () => expectError(run('merge', [a], {}, ws.out), 'invalid-options'));
});

describe('assemble', () => {
  it('reorders, deletes, duplicates, rotates, inserts blank and foreign pages', async () => {
    const r = await run('assemble', [a, b], { pages: [p(5), p(1, 0, 90), p(1), { kind: 'blank', width: 200, height: 100 }, p(2, 1, 180), p(1)] }, ws.out);
    const pages = await inspect(r.outputs[0].path);
    expect(pages.map((x) => x.text)).toEqual(['A-5', 'A-1', 'A-1', '', 'B-2', 'A-1']);
    expect(pages.map((x) => x.rotation)).toEqual([0, 90, 0, 0, 180, 0]);
    expect([pages[1].width, pages[1].height]).toEqual([600, 400]);
    expect([pages[3].width, pages[3].height]).toEqual([200, 100]);
    // The top-left block moves to the top-right corner after a clockwise quarter turn.
    expectColor(await pixel(r.outputs[0].path, 1, 0.95, 0.05), COLORS[0].map((c) => c * 255));
  });
  it('really removes deleted pages from the file', async () => {
    const r = await run('assemble', [a], { pages: [p(1), p(3)] }, ws.out);
    const flat = path.join(ws.dir, 'flat.pdf');
    await qpdf(['--stream-data=uncompress', r.outputs[0].path, flat]);
    const hex = (s: string) => Buffer.from(s).toString('hex').toUpperCase();
    const raw = (await readFile(flat, 'latin1')).toUpperCase();
    expect(raw).toContain(hex('A-1')); expect(raw).not.toContain(hex('A-2'));
  });
  it('rejects empty results and missing pages', async () => {
    await expectError(run('assemble', [a], { pages: [] }, ws.out), 'invalid-range');
    await expectError(run('assemble', [a], { pages: [p(6)] }, ws.out), 'invalid-range');
  });
  it('handles a long interleaved page list', async () => {
    const big = await makePdf(path.join(ws.dir, 'big.pdf'), 'P', 600);
    const refs = Array.from({ length: 1200 }, (_, i) => (i % 2 ? p((i % 5) + 1, 1) : p(600 - i / 2)));
    const r = await run('assemble', [big, a], { pages: refs }, ws.out);
    const t = await texts(r.outputs[0].path);
    expect(t).toHaveLength(1200); expect(t.slice(0, 4)).toEqual(['P-600', 'A-2', 'P-599', 'A-4']);
  });
});

describe('split', () => {
  it('into single pages', async () => {
    const r = await run('split', [a], { mode: 'single', ranges: [], every: 1 }, ws.out);
    expect(r.outputs).toHaveLength(5);
    expect((await Promise.all(r.outputs.map((o) => texts(o.path)))).flat()).toEqual(['A-1', 'A-2', 'A-3', 'A-4', 'A-5']);
    expect(path.basename(r.folder)).toBe('A é 漢 (1) & co - split');
  });
  it('every two pages, with a short last part', async () => {
    const r = await run('split', [a], { mode: 'every', ranges: [], every: 2 }, ws.out);
    expect(await Promise.all(r.outputs.map((o) => texts(o.path)))).toEqual([['A-1', 'A-2'], ['A-3', 'A-4'], ['A-5']]);
  });
  it('by ranges', async () => {
    const r = await run('split', [a], { mode: 'ranges', ranges: ['4-5', '1,3'], every: 0 }, ws.out);
    expect(await Promise.all(r.outputs.map((o) => texts(o.path)))).toEqual([['A-4', 'A-5'], ['A-1', 'A-3']]);
  });
  it('rejects bad ranges and one-page files', async () => {
    await expect(run('split', [a], { mode: 'ranges', ranges: ['4-9'], every: 0 }, ws.out)).rejects.toThrow('Page 9 does not exist');
    await expectError(run('split', [one], { mode: 'single', ranges: [], every: 1 }, ws.out), 'invalid-options');
  });
});

describe('rotate', () => {
  it('rotates selected pages', async () => {
    const r = await run('rotate', [a], { mode: 'rotate', angle: 270, pages: '2,4' }, ws.out);
    expect((await inspect(r.outputs[0].path)).map((x) => x.rotation)).toEqual([0, 270, 0, 270, 0]);
  });
  it('turns everything to landscape', async () => {
    const r = await run('rotate', [a], { mode: 'landscape', angle: 90, pages: '' }, ws.out);
    expect((await inspect(r.outputs[0].path)).every((x) => x.width > x.height)).toBe(true);
  });
});

describe('file safety', () => {
  it('never overwrites: numbers the copies', async () => {
    const names = [];
    for (let i = 0; i < 3; i++) names.push(path.basename((await run('rotate', [one], { mode: 'rotate', angle: 90, pages: '' }, ws.out)).outputs[0].path));
    expect(names).toEqual(['one - rotated.pdf', 'one - rotated (1).pdf', 'one - rotated (2).pdf']);
  });
  it('replaces the original only when it is the chosen file', async () => {
    const own = await makePdf(path.join(ws.dir, 'own.pdf'), 'OWN', 3);
    const r = await run('assemble', [own], { pages: [p(3), p(1)] }, ws.out, { outputFile: own });
    expect(r.outputs[0].path).toBe(own); expect(await texts(own)).toEqual(['OWN-3', 'OWN-1']);
  });
  it('leaves originals untouched and no temporary files after success or failure', async () => {
    const before = await readFile(a);
    await run('split', [a], { mode: 'single', ranges: [], every: 1 }, ws.out);
    await expectError(run('merge', [a, fixture('empty.pdf')], {}, ws.out), 'empty');
    expect((await readFile(a)).equals(before)).toBe(true);
    expect(ws.leftovers()).toEqual([]);
    expect(readdirSync(ws.out).filter((f) => f.endsWith('.part'))).toEqual([]);
  });
  it('reports an unavailable output folder', () => expectError(run('rotate', [one], { mode: 'rotate', angle: 90, pages: '' }, path.join(ws.dir, 'missing')), 'permission'));
  it('cancels without leaving output', async () => {
    const before = readdirSync(ws.out).length;
    const c = new AbortController();
    const big = await makePdf(path.join(ws.dir, 'cancel.pdf'), 'C', 300);
    const promise = run('pdf-to-images', [big], { format: 'png', dpi: 150, quality: 80, pages: '', combine: false }, ws.out, {}, c.signal, (f) => { if (f > 0.02) c.abort(); });
    await expectError(promise, 'cancelled');
    expect(readdirSync(ws.out).length).toBe(before); expect(ws.leftovers()).toEqual([]);
  });
  it('reports damaged, fake, empty and missing files', async () => {
    const rot = { mode: 'rotate', angle: 90, pages: '' } as const;
    await expectError(run('rotate', [fixture('fake.pdf')], rot, ws.out), 'unsupported');
    await expectError(run('rotate', [fixture('empty.pdf')], rot, ws.out), 'empty');
    await expect(run('rotate', [path.join(ws.dir, 'nope.pdf')], rot, ws.out)).rejects.toMatchObject({ code: 'ENOENT' });
    const { writeFile } = await import('node:fs/promises');
    const junk = path.join(ws.dir, 'junk.pdf'); await writeFile(junk, '%PDF-1.7\n' + 'garbage '.repeat(500));
    await expectError(run('rotate', [junk], rot, ws.out), 'corrupted');
    expect(existsSync(junk)).toBe(true);
  });
  it('repairs a PDF with a broken cross-reference table', async () => {
    const { writeFile } = await import('node:fs/promises');
    const flat = path.join(ws.dir, 'xref-ok.pdf'); await qpdf(['--object-streams=disable', a, flat]);
    const bad = path.join(ws.dir, 'xref-bad.pdf');
    await writeFile(bad, (await readFile(flat, 'latin1')).replace(/startxref\n\d+/, 'startxref\n12'), 'latin1');
    const r = await run('assemble', [bad], { pages: [p(2)] }, ws.out);
    expect(await texts(r.outputs[0].path)).toEqual(['A-2']);
  });
});
