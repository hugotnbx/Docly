import { Injectable, computed, effect, inject, signal } from '@angular/core';
import type { FileInfo, Job, JobError, Logo, LogoDetail, LogoFill, LogoFormat, LogoItem, Matrix } from '../../../../shared/contracts';
import { boxOf, colorsOf, cropped, cutOut, fillHoles, palette, recolored, shift, times, type Box } from '../../../../shared/logo';
import { api } from '../../state/api';
import { JobsStore, Unsaved } from '../../state/stores';

/** One line of the layer list: an element, or the heading of a group. */
export type Row = { kind: 'item'; item: LogoItem; inGroup: boolean } | { kind: 'group'; group: number; items: LogoItem[] };
/** While a colour is being chosen, all changes start from the same elements. Two colours that are equal for a moment stay two. */
interface Pick { items: LogoItem[]; colors: string[]; at: number; now: string }
export interface SaveChoice { format: LogoFormat; width: number; selected: boolean; crop: boolean; background: boolean }

/** The logo being worked on. Nothing touches the disk until the user saves. */
@Injectable({ providedIn: 'root' })
export class LogoState {
  private readonly jobs = inject(JobsStore);
  readonly file = signal<FileInfo | undefined>(undefined);
  readonly size = signal<{ width: number; height: number } | undefined>(undefined);
  /** From the lowest element to the highest. */
  readonly items = signal<LogoItem[]>([]);
  readonly selected = signal<ReadonlySet<number>>(new Set());
  readonly detail = signal<LogoDetail>(3);
  /** The file was saved by Docly and already had its elements. */
  readonly own = signal(false);
  readonly closed = signal<ReadonlySet<number>>(new Set());
  private readonly saved = signal(this.items());
  private readonly undoStack = signal<{ items: LogoItem[]; label: string; key?: string }[]>([]);
  private readonly redoStack = signal<{ items: LogoItem[]; label: string }[]>([]);
  private readonly pick = signal<Pick | undefined>(undefined);
  private picks = 0;

  readonly undoLabel = computed(() => this.undoStack().at(-1)?.label);
  readonly redoLabel = computed(() => this.redoStack().at(-1)?.label);
  readonly dirty = computed(() => this.items() !== this.saved());
  readonly edited = computed(() => this.undoStack().length > 0);
  readonly chosen = computed(() => this.items().filter((i) => this.selected().has(i.id)));
  readonly box = computed(() => boxOf(this.chosen().filter((i) => !i.hidden)));
  readonly groups = computed(() => new Set(this.chosen().flatMap((i) => i.group ?? [])));
  /** Whether the selection is exactly one whole group. */
  readonly isGroup = computed(() => { const c = this.chosen(), g = c[0]?.group; return !!g && c.every((i) => i.group === g) && c.length === this.items().filter((i) => i.group === g).length; });
  /** Colours of the selection, or else of the whole logo. */
  readonly colors = computed(() => { const p = this.pick(); return p ? p.colors.with(p.at, p.now) : palette(this.chosen().length ? this.chosen().map((i) => ({ ...i, hidden: undefined })) : this.items()); });
  /** The lowest element, when it fills the picture. */
  readonly background = computed(() => { const s = this.size(), b = this.items()[0]; return s && b && this.fills(b) ? b : undefined; });
  readonly rows = computed(() => {
    const out: Row[] = [], all = this.items();
    for (let k = all.length - 1; k >= 0; k--) {
      const item = all[k], g = item.group;
      if (g && all[k + 1]?.group !== g) out.push({ kind: 'group', group: g, items: all.filter((i) => i.group === g) });
      if (!g || !this.closed().has(g)) out.push({ kind: 'item', item, inGroup: !!g });
    }
    return out;
  });

  constructor() {
    const unsaved = inject(Unsaved);
    effect(() => unsaved.set('edit-logo', this.dirty() ? (this.file()?.name ?? '') : ''));
  }
  async open(file: FileInfo, detail: LogoDetail): Promise<JobError | undefined> {
    const r = await api.splitLogo(file.path, detail);
    if (!r.ok) return r.error;
    this.reset();
    const { width, height, items, own } = r.value;
    this.file.set(file); this.size.set({ width, height }); this.items.set(items); this.saved.set(items); this.detail.set(detail); this.own.set(!!own);
    return undefined;
  }
  close(): void { this.reset(); this.file.set(undefined); this.size.set(undefined); }
  private reset(): void { this.items.set([]); this.saved.set(this.items()); this.undoStack.set([]); this.redoStack.set([]); this.selected.set(new Set()); this.closed.set(new Set()); this.pick.set(undefined); }
  fills(i: LogoItem): boolean { const s = this.size()!, b = boxOf([i]); return !!b && b.x < 1 && b.y < 1 && b.x + b.width > s.width - 1 && b.y + b.height > s.height - 1; }

  // Selection
  /** With `add`, elements are added to the selection, or taken out of it again. A group is chosen as a whole unless `alone`. */
  select(id: number, add = false, alone = false): void {
    const g = alone ? undefined : this.items().find((i) => i.id === id)?.group, ids = g ? this.items().filter((i) => i.group === g).map((i) => i.id) : [id];
    if (!add) return this.choose(ids);
    const next = new Set(this.selected()), out = next.has(id);
    for (const i of ids) if (out) next.delete(i); else next.add(i);
    this.selected.set(next);
  }
  choose(ids: Iterable<number>): void { this.selected.set(new Set(ids)); }
  all(): void { const b = this.background()?.id; this.choose(this.items().filter((i) => !i.hidden && i.id !== b).map((i) => i.id)); }
  withColor(color: string): void { this.choose(this.items().filter((i) => !i.hidden && colorsOf(i.fill).includes(color)).map((i) => i.id)); }
  within(b: Box): number[] {
    const hit = this.items().filter((i) => { if (i.hidden) return false; const q = boxOf([i]); return !!q && q.x >= b.x && q.y >= b.y && q.x + q.width <= b.x + b.width && q.y + q.height <= b.y + b.height; }), groups = new Set(hit.flatMap((i) => i.group ?? []));
    return this.items().filter((i) => hit.includes(i) || (i.group && groups.has(i.group) && !i.hidden)).map((i) => i.id);
  }
  fold(g: number): void { const next = new Set(this.closed()); if (!next.delete(g)) next.add(g); this.closed.set(next); }

  // Changes
  /** Changes with the same key in a row, such as dragging a slider, are undone together. */
  private change(label: string, items: LogoItem[], key?: string): void {
    if (!key || this.undoStack().at(-1)?.key !== key) this.undoStack.update((s) => [...s.slice(-199), { items: this.items(), label, key }]);
    this.redoStack.set([]);
    this.items.set(items);
  }
  private each(label: string, f: (i: LogoItem) => LogoItem, key?: string): void { const s = this.selected(); if (s.size) this.change(label, this.items().map((i) => (s.has(i.id) ? f(i) : i)), key); }
  transform(m: Matrix, label: string, key?: string): void { this.each(label, (i) => ({ ...i, at: times(m, i.at) }), key); }
  remove(): void { const s = this.selected(); if (!s.size) return; this.change('delete', this.items().filter((i) => !s.has(i.id))); this.choose([]); }
  show(ids: Iterable<number>, visible: boolean): void {
    const s = new Set(ids), shown = ({ hidden: _, ...i }: LogoItem): LogoItem => i;
    this.change(visible ? 'show' : 'hide', this.items().map((i) => (s.has(i.id) ? (visible ? shown(i) : { ...i, hidden: true }) : i)));
  }
  rename(id: number, name: string): void { const clean = name.replace(/\s+/g, ' ').trim().slice(0, 80); if (clean && clean !== this.items().find((i) => i.id === id)?.name) this.change('rename', this.items().map((i) => (i.id === id ? { ...i, name: clean } : i))); }
  opacity(value: number): void { this.each('opacity', (i) => ({ ...i, opacity: value }), `opacity ${[...this.selected()].join()}`); }
  private free(): number { return Math.max(0, ...this.items().map((i) => i.id)) + 1; }
  private freeGroup(): number { return Math.max(0, ...this.items().map((i) => i.group ?? 0)) + 1; }
  duplicate(): void {
    const c = this.chosen(), s = this.size()!; if (!c.length) return;
    const by = Math.max(4, Math.round(Math.max(s.width, s.height) * 0.02)), groups = new Map<number, number>(); let id = this.free(), g = this.freeGroup();
    const copies = c.map((i): LogoItem => { const own = i.group; if (own && !groups.has(own)) groups.set(own, g++); const copy = { ...i, id: id++, at: times(shift(by, by), i.at) }; return own ? { ...copy, group: groups.get(own)! } : copy; }), top = this.items().indexOf(c.at(-1)!);
    // Above the highest chosen one, but never in the middle of a group.
    let at = top + 1; const all = this.items(); while (at < all.length && all[at].group && all[at].group === all[at - 1].group) at++;
    this.change('duplicate', all.toSpliced(at, 0, ...copies)); this.choose(copies.map((i) => i.id));
  }
  group(): void {
    const c = this.chosen(); if (c.length < 2) return;
    const s = this.selected(), g = this.freeGroup(), all = this.items(), top = all.indexOf(c.at(-1)!); let at = top + 1;
    while (at < all.length && all[at].group && all[at].group === all[at - 1].group) at++;
    this.change('group', [...all.slice(0, at).filter((i) => !s.has(i.id)), ...c.map((i) => ({ ...i, group: g })), ...all.slice(at).filter((i) => !s.has(i.id))]);
  }
  ungroup(): void { const g = this.groups(); if (g.size) this.change('ungroup', this.items().map(({ group, ...i }): LogoItem => (group && !g.has(group) ? { ...i, group } : i))); }
  /** Moves the selection past the next element or group, or to the end. */
  order(up: boolean, end = false): void {
    const s = this.selected(), all = this.items(), low = this.background(); if (!s.size) return;
    // Nothing goes below the background, where it could not be seen.
    const base = low && !s.has(low.id) && !low.group ? [low] : [], blocks: LogoItem[][] = []; for (const i of all.slice(base.length)) { const last = blocks.at(-1); if (last && i.group && last[0].group === i.group) last.push(i); else blocks.push([i]); }
    // Single elements of a group move within it.
    const g = this.chosen()[0].group, inner = !!g && !this.isGroup() && this.chosen().every((i) => i.group === g), list = inner ? all.filter((i) => i.group === g).map((i) => [i]) : blocks, mine = (b: LogoItem[]) => b.some((i) => s.has(i.id));
    let next: LogoItem[][];
    if (end) next = up ? [...list.filter((b) => !mine(b)), ...list.filter(mine)] : [...list.filter(mine), ...list.filter((b) => !mine(b))];
    else { next = [...list]; const n = next.length; for (let q = 1; q < n; q++) { const k = up ? n - 1 - q : q, other = up ? k + 1 : k - 1; if (mine(next[k]) && !mine(next[other])) [next[k], next[other]] = [next[other], next[k]]; } }
    const flat = next.flat(), items = inner ? (() => { let k = 0; return all.map((i) => (i.group === g ? flat[k++] : i)); })() : [...base, ...flat];
    if (items.some((i, k) => i !== all[k])) this.change(up ? 'move up' : 'move down', items);
  }
  canCut = computed(() => this.chosen().length === 1 && !this.chosen()[0].hidden && !!cutOut(this.items(), this.chosen()[0].id));
  cut(): void { const [one] = this.chosen(), items = one && cutOut(this.items(), one.id); if (items) { this.change('cut out', items); this.choose([]); } }
  fill(): void { const [one] = this.chosen(); if (one) this.change('fill holes', fillHoles(this.items(), one.id)); }

  // Colours
  /** One step while a colour is being chosen. `done` ends it. */
  recolor(at: number, to: string, done = false): void {
    const now = this.pick()?.at === at ? this.pick()! : { items: this.items(), colors: this.colors(), at, now: '' };
    if (now.now === '') this.picks++;
    const from = now.colors[at], s = this.selected(), color = to.toLowerCase();
    if (from === undefined) return;
    if (color !== (now.now || from)) this.change('colour', now.items.map((i) => (!s.size || s.has(i.id) ? { ...i, fill: recolored(i.fill, from, color) } : i)), `colour ${this.picks}`);
    this.pick.set(done ? undefined : { ...now, now: color });
  }
  settle(): void { this.pick.set(undefined); }
  /** Gives the chosen elements one plain colour instead of a gradient or a picture. */
  plain(color: string, key?: string): void { const fill: LogoFill = { kind: 'solid', color }; this.each('colour', (i) => ({ ...i, fill }), key); }

  undo(): void { this.step(this.undoStack, this.redoStack); }
  redo(): void { this.step(this.redoStack, this.undoStack); }
  private step(from: typeof this.redoStack, to: typeof this.redoStack): void {
    const s = from().at(-1); if (!s) return;
    this.pick.set(undefined);
    from.update((l) => l.slice(0, -1)); to.update((l) => [...l, { items: this.items(), label: s.label }]);
    this.items.set(s.items);
    const ids = new Set(s.items.map((i) => i.id)); this.choose([...this.selected()].filter((i) => ids.has(i)));
  }

  /** What a file would contain. */
  result(c: SaveChoice): Logo {
    const s = this.size()!, b = this.background()?.id, items = this.items().filter((i) => (c.selected ? this.selected().has(i.id) : true) && (c.background || i.id !== b)), logo = { ...s, items };
    return c.crop ? cropped(logo) : logo;
  }
  write(c: SaveChoice, target: string): Promise<Job> { return this.jobs.run({ operation: 'edit-logo', inputs: [], options: { logo: this.result(c), format: c.format, width: c.width }, outputFile: target }); }
  markSaved(items: LogoItem[]): void { if (items === this.items()) this.saved.set(items); }
}
