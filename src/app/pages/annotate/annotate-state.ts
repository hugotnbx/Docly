import { Injectable, computed, effect, inject, signal } from '@angular/core';
import type { Annotation, DrawShape, Job, JobError, PdfInfo, Point, Signature, TextRun } from '../../../../shared/contracts';
import { MAX_SIGNATURES } from '../../../../shared/contracts';
import { LINE_HEIGHT, boxOf, type Box } from '../../../../shared/annotation-shapes';
import { api } from '../../state/api';
import { JobsStore, Unsaved } from '../../state/stores';
import { layout, loadFont, measure } from './fonts';
import { PageTexts } from './page-text';

interface Base { uid: number; /** Counts from 0. */ page: number }
/** `width` 0: as wide as the text. Otherwise lines break at that width. */
export interface TextItem extends Base { kind: 'text'; x: number; y: number; width: number; runs: TextRun[] }
export interface ImageItem extends Base { kind: 'image'; x: number; y: number; width: number; height: number; path: string }
export interface DrawItem extends Base { kind: 'draw'; shape: DrawShape; points: Point[]; color: string; width: number }
/** A signature, or a copy of one: an outline that is stretched to its box. */
export interface InkItem extends Base { kind: 'ink'; x: number; y: number; width: number; height: number; path: string; size: [number, number]; color: string }
export type Item = TextItem | ImageItem | DrawItem | InkItem;

export const linesOf = (t: TextItem) => layout(t.runs, t.width);
export const heightOf = (line: TextRun[]) => Math.max(...line.map((r) => r.size)) * LINE_HEIGHT;
export function bounds(i: Item): Box {
  if (i.kind === 'draw') return boxOf(i.points);
  if (i.kind === 'image' || i.kind === 'ink') return i;
  const lines = linesOf(i);
  return { x: i.x, y: i.y, width: i.width || Math.max(...lines.map((l) => l.reduce((n, r) => n + measure(r), 0))), height: lines.reduce((n, l) => n + heightOf(l), 0) };
}
export function moved<T extends Item>(i: T, dx: number, dy: number): T {
  return i.kind === 'draw' ? { ...i, points: i.points.map(([x, y]): Point => [x + dx, y + dy]) } : { ...i, x: i.x + dx, y: i.y + dy };
}

/** The user's own signatures, kept on this device. */
@Injectable({ providedIn: 'root' })
export class Signatures {
  readonly list = signal<Signature[]>([]);
  readonly loaded = api.getSignatures().then((l) => this.list.set(l));
  add(s: Signature): void { this.set([s, ...this.list()].slice(0, MAX_SIGNATURES)); }
  remove(id: string): void { this.set(this.list().filter((s) => s.id !== id)); }
  private set(l: Signature[]): void { this.list.set(l); void api.setSignatures(l); }
}

/** A document and what was added to it. Nothing touches the disk until the user saves. */
@Injectable({ providedIn: 'root' })
export class AnnotateState {
  private readonly jobs = inject(JobsStore);
  readonly texts = new PageTexts();
  private next = 1;
  private password?: string;
  readonly pdf = signal<PdfInfo | undefined>(undefined);
  readonly items = signal<Item[]>([]);
  readonly selected = signal<number | undefined>(undefined);
  private readonly saved = signal(this.items());
  private readonly undoStack = signal<{ items: Item[]; label: string; key?: string }[]>([]);
  private readonly redoStack = signal<{ items: Item[]; label: string }[]>([]);
  readonly undoLabel = computed(() => this.undoStack().at(-1)?.label);
  readonly redoLabel = computed(() => this.redoStack().at(-1)?.label);
  readonly dirty = computed(() => this.items() !== this.saved());
  readonly current = computed(() => this.items().find((i) => i.uid === this.selected()));
  readonly byPage = computed(() => {
    const map = new Map<number, Item[]>();
    // Marker strokes lie below everything else, as in the saved file.
    const marker = (i: Item) => Number(i.kind === 'draw' && i.shape === 'highlighter');
    for (const i of this.items().toSorted((a, b) => marker(b) - marker(a))) map.set(i.page, [...(map.get(i.page) ?? []), i]);
    return map;
  });

  constructor() {
    const unsaved = inject(Unsaved);
    effect(() => unsaved.set('annotate', this.dirty() ? (this.pdf()?.name ?? '') : ''));
  }
  async open(path: string, password?: string): Promise<JobError | undefined> {
    const [r] = await Promise.all([api.openPdf(path, password), loadFont('sans')]);
    if (!r.ok) return r.error;
    this.reset(); this.pdf.set(r.value); this.password = password;
    return undefined;
  }
  close(): void { this.reset(); this.pdf.set(undefined); }
  private reset(): void { this.items.set([]); this.saved.set(this.items()); this.undoStack.set([]); this.redoStack.set([]); this.selected.set(undefined); this.texts.clear(); }

  uid(): number { return this.next++; }
  /** Changes with the same key in a row, such as dragging a slider, are undone together. */
  private change(label: string, items: Item[], key?: string): void {
    if (!key || this.undoStack().at(-1)?.key !== key) this.undoStack.update((s) => [...s.slice(-199), { items: this.items(), label, key }]);
    this.redoStack.set([]);
    this.items.set(items);
  }
  /** Adds the item, or replaces the one with the same id. */
  put(item: Item, label: string, key?: string): void {
    const at = this.items().findIndex((i) => i.uid === item.uid);
    this.change(label, at < 0 ? [...this.items(), item] : this.items().with(at, item), key);
  }
  remove(uid: number): void { this.change('delete', this.items().filter((i) => i.uid !== uid)); if (this.selected() === uid) this.selected.set(undefined); }
  duplicate(item: Item): void { const copy = moved({ ...item, uid: this.uid() }, 12, 12); this.put(copy, 'duplicate'); this.selected.set(copy.uid); }
  undo(): void { this.step(this.undoStack, this.redoStack); }
  redo(): void { this.step(this.redoStack, this.undoStack); }
  private step(from: typeof this.redoStack, to: typeof this.redoStack): void {
    const s = from().at(-1);
    if (!s) return;
    from.update((l) => l.slice(0, -1));
    to.update((l) => [...l, { items: this.items(), label: s.label }]);
    this.items.set(s.items);
    if (!this.current()) this.selected.set(undefined);
  }

  write(target: string): Promise<Job> {
    const items = this.items().map((i): Annotation => {
      const page = i.page + 1;
      if (i.kind === 'text') return { kind: 'text', page, x: i.x, y: i.y, lines: linesOf(i) };
      if (i.kind === 'image') { const { x, y, width, height, path } = i; return { kind: 'image', page, x, y, width, height, path }; }
      if (i.kind === 'ink') { const { x, y, width, height, path, size, color } = i; return { kind: 'ink', page, x, y, width, height, path, size, color }; }
      const { shape, points, color, width } = i; return { kind: 'draw', page, shape, points, color, width };
    });
    return this.jobs.run({ operation: 'annotate', inputs: [{ path: this.pdf()!.path, password: this.password }], options: { items }, outputFile: target });
  }
  markSaved(): void { this.saved.set(this.items()); }
}
