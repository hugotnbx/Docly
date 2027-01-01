import { describe, expect, it } from 'vitest';
import type { Logo, LogoItem } from '../../shared/contracts';
import { UNMOVED, area, boxOf, cropped, cutOut, fillHoles, fromSvg, hasHoles, inside, inverse, isLogo, palette, place, polygon, recolored, scaled, shift, times, toSvg, turned } from '../../shared/logo';

const box = (x: number, y: number, w: number, h = w) => `M${x} ${y}L${x + w} ${y}L${x + w} ${y + h}L${x} ${y + h}Z`;
const item = (id: number, d: string, color = '#ff0000', more: Partial<LogoItem> = {}): LogoItem => ({ id, name: `Shape ${id}`, d, at: UNMOVED, opacity: 1, fill: { kind: 'solid', color }, ...more });
const PNG = 'data:image/png;base64,iVBORw0KGgo=';
const logo = (...items: LogoItem[]): Logo => ({ width: 100, height: 80, items });

describe('elements of a logo', () => {
  it('moves, sizes and turns around a point, and back', () => {
    const m = times(shift(5, 3), times(turned(0.7, [20, 10]), scaled(2, [4, 4]))), [x, y] = place(inverse(m), place(m, [7, 9])); expect(x).toBeCloseTo(7); expect(y).toBeCloseTo(9);
    expect(place(scaled(3, [10, 10]), [10, 10])).toEqual([10, 10]); const [a, b] = place(turned(Math.PI / 2, [0, 0]), [1, 0]); expect(a).toBeCloseTo(0); expect(b).toBeCloseTo(1);
    expect(boxOf([item(1, box(0, 0, 10)), item(2, box(0, 0, 10), '#000000', { at: shift(30, 20) })])).toEqual({ x: 0, y: 0, width: 40, height: 30 }); expect(boxOf([])).toBeUndefined();
  });
  it('cuts an element out of the one below, also after a move, but only when it lies on a single one', () => {
    const list = [item(1, box(0, 0, 50)), item(2, box(0, 0, 10), '#ffffff', { at: shift(20, 20) })], [only, ...rest] = cutOut(list, 2)!; expect(rest).toEqual([]);
    expect(inside(polygon(only.d), [25, 25])).toBe(false); expect(inside(polygon(only.d), [5, 5])).toBe(true); expect(hasHoles(only)).toBe(true);
    expect(cutOut([list[0], { ...list[1], at: shift(45, 20) }], 2)).toBeUndefined(); expect(cutOut(list, 1)).toBeUndefined();
  });
  it('turns holes into elements that show the colour behind them', () => {
    const ring = item(2, box(10, 10, 30) + box(20, 20, 10)), all = fillHoles([item(1, box(0, 0, 60), '#00ff00'), ring, item(3, box(0, 0, 5))], 2);
    expect(all.map((i) => i.id)).toEqual([1, 2, 4, 3]); expect(hasHoles(all[1])).toBe(false); expect(all[2].fill).toEqual({ kind: 'solid', color: '#00ff00' }); expect(area(polygon(all[2].d)[0])).toBe(100);
  });
  it('crops to what is visible and lists the colours', () => {
    const c = cropped(logo(item(1, box(40, 30, 10)), item(2, box(0, 0, 90), '#0000ff', { hidden: true }))); expect([c.width, c.height, c.items.length]).toEqual([10, 10, 1]); expect(boxOf(c.items)).toEqual({ x: 0, y: 0, width: 10, height: 10 });
    const grey = { kind: 'gradient' as const, from: [0, 0] as [number, number], to: [9, 9] as [number, number], stops: [{ at: 0, color: '#111111' }, { at: 1, color: '#ff0000' }] };
    expect(palette([item(1, box(0, 0, 9)), item(2, box(0, 0, 9), '', { fill: grey }), item(3, box(0, 0, 9), '#00ff00', { hidden: true })])).toEqual(['#ff0000', '#111111']);
    expect(recolored(grey, '#111111', '#222222')).toMatchObject({ stops: [{ color: '#222222' }, { color: '#ff0000' }] }); expect(recolored(grey, '#999999', '#222222')).toBe(grey);
  });
  it('an SVG made by Docly opens again with every element, and a changed one does not pretend to', () => {
    const full = logo(item(1, box(0, 0, 50), '#ff0000', { name: 'A "red" <b> & é\u201c', group: 3 }), item(2, 'M1 2C3.5 4 5 6 7 8L9.25 -1Z', '', { at: [0.5, 0.25, -0.25, 0.5, 10, 20.1235], opacity: 0.5, hidden: true, fill: { kind: 'gradient', from: [0, 0.5], to: [10, 20], stops: [{ at: 0, color: '#000000' }, { at: 0.5, color: '#123456' }, { at: 1, color: '#ffffff' }] } }), item(7, box(1, 1, 5), '', { fill: { kind: 'picture', x: 1, y: 1, width: 5, height: 5, image: PNG } }));
    const svg = toSvg(full); expect(fromSvg(svg)).toEqual(full); expect(svg).not.toContain('<b>');
    for (const other of [svg.replace('#ff0000', '#ff0001 '), svg.replace('</svg>', '<script>alert(1)</script></svg>'), svg.replace('data-docly="logo-1" ', ''), '<svg xmlns="http://www.w3.org/2000/svg"/>', '']) expect(fromSvg(other)).toBeUndefined();
  });
  it('refuses drawings that could bring something else into a file', () => {
    expect(isLogo(logo(item(1, box(0, 0, 5))))).toBe(true);
    const bad: unknown[] = [logo(item(1, 'M0 0"/><script>Z')), logo(item(1, box(0, 0, 5), 'red" onload="x')), logo(item(1, box(0, 0, 5)), item(1, box(0, 0, 5))), logo(item(1, box(0, 0, 5), '', { fill: { kind: 'picture', x: 0, y: 0, width: 1, height: 1, image: `${PNG}"/><script>` } })), logo(item(1, box(0, 0, 5), '', { at: [1, 0, 0, 1, NaN, 0] })), { width: 0, height: 5, items: [] }, { width: 5, height: 5 }, null];
    for (const b of bad) expect(isLogo(b as Logo)).toBe(false);
  });
});
