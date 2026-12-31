import { computed, signal } from '@angular/core';
import type { PageText, Point, TextLine } from '../../../../shared/contracts';
import type { Box } from '../../../../shared/annotation-shapes';
import { api } from '../../state/api';

type Place = [line: number, char: number];
interface Selection { page: number; from: Place; to: Place }
/** Where the mouse was dragged. It selects as soon as the text of the page has arrived. */
interface Dragged { page: number; start: Point; end: Point }
const start = (l: TextLine, i: number) => (i ? l.edges[i - 1] : l.x);

/** The document's own text: found under the mouse, selected and copied. */
export class PageTexts {
  private readonly pages = signal<ReadonlyMap<number, PageText>>(new Map());
  private readonly loading = new Set<number>();
  private round = 0;
  private readonly selection = signal<Selection | Dragged | undefined>(undefined);
  private readonly places = computed((): Selection | undefined => {
    const s = this.selection();
    if (!s || 'from' in s) return s;
    const from = this.nearest(s.page, s.start), to = this.nearest(s.page, s.end);
    return from && to && { page: s.page, from, to };
  });
  /** The selection from top to bottom. */
  private readonly ordered = computed(() => {
    const s = this.places();
    if (!s || (s.from[0] === s.to[0] && s.from[1] === s.to[1])) return undefined;
    const back = s.to[0] < s.from[0] || (s.to[0] === s.from[0] && s.to[1] < s.from[1]);
    return { page: s.page, from: back ? s.to : s.from, to: back ? s.from : s.to };
  });
  readonly page = computed(() => this.ordered()?.page);
  readonly boxes = computed((): Box[] => this.parts().map(({ line, a, b }) => ({ x: start(line, a), y: line.y, width: line.edges[b - 1] - start(line, a), height: line.height })));

  clear(): void { this.round++; this.pages.set(new Map()); this.loading.clear(); this.unselect(); }
  unselect(): void { this.selection.set(undefined); }
  async load(docId: string, page: number): Promise<void> {
    if (this.pages().has(page) || this.loading.has(page)) return;
    this.loading.add(page);
    const round = this.round, text = await api.pageText(docId, page);
    if (round === this.round) this.pages.update((m) => new Map(m).set(page, text));
  }
  allowed(page: number): boolean { return this.pages().get(page)?.allowed ?? true; }
  over(page: number, [x, y]: Point): boolean { return !!this.pages().get(page)?.lines.some((l) => y >= l.y && y <= l.y + l.height && x >= l.x && x <= l.edges.at(-1)!); }
  /** The closest place in the text to a point. */
  private nearest(page: number, [x, y]: Point): Place | undefined {
    let best: number | undefined, least = Infinity;
    const lines = this.pages().get(page)?.lines ?? [];
    for (const [i, l] of lines.entries()) {
      const dy = Math.max(l.y - y, 0, y - l.y - l.height), dx = Math.max(l.x - x, 0, x - l.edges.at(-1)!), d = dy * 1000 + dx;
      if (d < least) { least = d; best = i; }
    }
    if (best === undefined) return undefined;
    const l = lines[best], c = l.edges.findIndex((e, i) => x < (start(l, i) + e) / 2);
    return [best, c < 0 ? l.edges.length : c];
  }
  begin(page: number, at: Point): void { this.selection.set({ page, start: at, end: at }); }
  extend(at: Point): void { const s = this.selection(); if (s && 'start' in s) this.selection.set({ ...s, end: at }); }
  word(page: number, at: Point): void {
    const p = this.over(page, at) ? this.nearest(page, at) : undefined;
    if (!p) return;
    const { chars } = this.pages().get(page)!.lines[p[0]], letter = (c?: string) => !!c && /[\p{L}\p{N}_'’-]/u.test(c);
    let [a, b] = [p[1], p[1]];
    while (letter(chars[a - 1])) a--;
    while (letter(chars[b])) b++;
    this.selection.set({ page, from: [p[0], a], to: [p[0], Math.max(b, a)] });
  }
  all(page: number): void { const lines = this.pages().get(page)?.lines; if (lines?.length) this.selection.set({ page, from: [0, 0], to: [lines.length - 1, lines.at(-1)!.chars.length] }); }
  private parts(): { line: TextLine; a: number; b: number }[] {
    const s = this.ordered(), lines = s && this.pages().get(s.page)?.lines;
    if (!s || !lines) return [];
    return lines.slice(s.from[0], s.to[0] + 1).map((line, n, l) => ({ line, a: n ? 0 : s.from[1], b: n === l.length - 1 ? s.to[1] : line.chars.length })).filter(({ a, b }) => b > a);
  }
  text(): string {
    let out = '', before: TextLine | undefined;
    for (const { line, a, b } of this.parts()) {
      if (before) out += Math.abs(before.y + before.height - line.y - line.height) < line.height * 0.3 ? ' ' : '\n';
      out += line.chars.slice(a, b).join(''); before = line;
    }
    return out.replace(/\u00ad\n/g, '').replace(/\u00ad/g, '').replace(/ +\n/g, '\n');
  }
}
