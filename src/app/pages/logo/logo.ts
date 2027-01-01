import { NgTemplateOutlet } from '@angular/common';
import { ChangeDetectorRef, Component, ElementRef, HostListener, computed, effect, inject, signal, untracked, viewChild } from '@angular/core';
import { Router } from '@angular/router';
import type { FileInfo, JobError, LogoDetail, LogoFormat, LogoItem, Matrix, Point } from '../../../../shared/contracts';
import { UNMOVED, boxOf, colorsOf, hasHoles, place, scaled, shift, times, turned, type Box } from '../../../../shared/logo';
import { api, device, mobile } from '../../state/api';
import { nameOf, plural, stem } from '../../state/format';
import { Handoff, Toasts } from '../../state/stores';
import { toolById } from '../../state/tools';
import { Dialog, DropTarget, Icon, Segmented, Switch, type Choice } from '../../ui/controls';
import { LogoState, type SaveChoice } from './logo-state';

const MARGIN = 56, MAX_ZOOM = 24;
type Corner = 'nw' | 'ne' | 'se' | 'sw';
/** What a pointer is doing. Nothing moves until it has gone a few pixels, so that a click stays a click. */
interface Gesture { kind: 'move' | 'size' | 'turn' | 'area' | 'pan'; from: Point; screen: Point; scroll: Point; moving: boolean; box?: Box; corner?: Corner; id?: number; add: boolean }

@Component({ selector: 'app-logo', imports: [NgTemplateOutlet, Icon, DropTarget, Dialog, Segmented, Switch], templateUrl: './logo.html', styleUrl: './logo.scss' })
export class LogoPage {
  readonly s = inject(LogoState);
  private readonly toasts = inject(Toasts);
  private readonly router = inject(Router);
  private readonly changes = inject(ChangeDetectorRef);
  private readonly area = viewChild<ElementRef<HTMLElement>>('area');
  private readonly sheet = viewChild<ElementRef<SVGSVGElement>>('sheet');
  private readonly losing = viewChild.required<Dialog>('losing');
  private readonly saveAs = viewChild.required<Dialog>('saveAs');
  readonly mobile = mobile; readonly device = device; readonly plural = plural; readonly hasHoles = hasHoles;
  readonly formats = toolById('edit-logo')!.formats;
  readonly corners: Corner[] = ['nw', 'ne', 'se', 'sw'];
  readonly tabs: Choice<'edit' | 'layers'>[] = [{ value: 'edit', label: 'Edit' }, { value: 'layers', label: 'Layers' }];
  readonly types: Choice<LogoFormat>[] = [{ value: 'png', label: 'PNG' }, { value: 'svg', label: 'SVG' }, { value: 'pdf', label: 'PDF' }];

  readonly busy = signal('');
  readonly problem = signal<JobError | undefined>(undefined);
  readonly saving = signal(false);
  readonly tab = signal<'edit' | 'layers'>('edit');
  readonly zoom = signal(1);
  private readonly fitted = signal(1);
  readonly scale = computed(() => this.fitted() * this.zoom());
  readonly live = signal<Matrix>(UNMOVED);
  readonly marquee = signal<Box | undefined>(undefined);
  readonly hovered = signal<number | undefined>(undefined);
  readonly renaming = signal<number | undefined>(undefined);
  readonly allColors = signal(false);
  readonly level = signal<LogoDetail>(3);
  readonly choice = signal<SaveChoice>({ format: 'png', width: 1000, selected: false, crop: false, background: true });
  private gesture?: Gesture;
  private readonly fingers = new Map<number, Point>();
  private spread?: { distance: number; zoom: number };
  /** What to do after the user agrees to lose the changes. */
  private after: () => void = () => {};

  readonly frame = computed(() => { const b = this.s.box(); return b ? ([[b.x, b.y], [b.x + b.width, b.y], [b.x + b.width, b.y + b.height], [b.x, b.y + b.height]] as Point[]).map((p) => place(this.live(), p)) : undefined; });
  readonly one = computed(() => (this.s.chosen().length === 1 ? this.s.chosen()[0] : undefined));
  readonly special = computed(() => this.s.chosen().some((i) => i.fill.kind !== 'solid'));
  readonly opacity = computed(() => Math.round((this.s.chosen()[0]?.opacity ?? 1) * 100));
  readonly shownColors = computed(() => (this.allColors() ? this.s.colors() : this.s.colors().slice(0, 12)));
  readonly heading = computed(() => { const c = this.s.chosen(), g = this.s.isGroup(); return !c.length ? '' : c.length === 1 ? c[0].name : g ? `Group of ${c.length}` : plural(c.length, 'element'); });
  readonly photo = computed(() => this.s.items().length === 1 && this.s.items()[0].fill.kind === 'picture' && !this.s.edited() && !this.s.own());
  readonly many = computed(() => this.s.items().length > 400 && !this.s.edited() && !this.s.own());
  readonly resultSize = computed(() => { const l = this.saveAs().open() ? this.s.result(this.choice()) : undefined; return l?.items.some((i) => !i.hidden) ? { width: l.width, height: l.height } : undefined; });

  constructor() {
    this.receive(inject(Handoff).take());
    this.level.set(this.s.detail());
    effect(() => { if (this.s.size() && this.area()) untracked(() => this.fit()); });
    effect(() => { this.s.selected(); untracked(() => { this.s.settle(); this.allColors.set(false); this.showRow(); }); });
  }

  // Files
  back(): void { void this.router.navigateByUrl('/'); }
  close(): void { this.sure(() => { this.s.close(); this.problem.set(undefined); }); }
  /** Runs at once, or after a question when there are changes that no file has. */
  private sure(then: () => void): void { if (this.s.dirty()) { this.after = then; this.losing().show(); } else then(); }
  agreed(): void { this.losing().close(); this.after(); }
  async browse(): Promise<void> { this.receive(await api.pickFiles(['image', 'drawing'], false)); }
  receive(files: FileInfo[]): void {
    const f = files.find((q) => !q.error) ?? files[0];
    if (!f) return;
    if (f.error) this.toasts.show('bad', `“${f.name}”: ${f.error.message}`); else this.sure(() => void this.load(f, 3));
  }
  private async load(file: FileInfo, detail: LogoDetail): Promise<void> {
    if (this.busy()) return;
    this.busy.set(file.name); this.problem.set(undefined);
    const error = await this.s.open(file, detail).finally(() => this.busy.set(''));
    this.level.set(this.s.detail());
    if (error) this.s.file() ? this.toasts.show('bad', `${error.message} ${error.hint ?? ''}`) : this.problem.set(error); else this.zoom.set(1);
  }
  setDetail(v: number): void {
    const level = v as LogoDetail, file = this.s.file()!; this.level.set(level);
    if (level === this.s.detail()) return;
    if (!this.s.edited()) return void this.load(file, level);
    this.after = () => void this.load(file, level); this.losing().show();
  }
  /** The question was answered with no: the slider goes back. */
  kept(): void { if (!this.busy()) this.level.set(this.s.detail()); }

  // Drawing
  matrix = (m: Matrix) => `matrix(${m.join(' ')})`;
  at(i: LogoItem): string { return this.matrix(this.s.selected().has(i.id) ? times(this.live(), i.at) : i.at); }
  /** A small picture of one element, with a little space around it. */
  view(i: LogoItem): string { let v = this.views.get(i); if (!v) this.views.set(i, (v = this.look(i))); return v; }
  private readonly views = new WeakMap<LogoItem, string>();
  private look(i: LogoItem): string { const b = boxOf([i]) ?? { x: 0, y: 0, width: 1, height: 1 }, side = Math.max(b.width, b.height, 1e-3) * 1.12; return `${b.x + b.width / 2 - side / 2} ${b.y + b.height / 2 - side / 2} ${side} ${side}`; }
  pale(i: LogoItem): boolean { const c = colorsOf(i.fill); return c.length > 0 && c.every((h) => [1, 3, 5].reduce((n, k) => n + parseInt(h.slice(k, k + 2), 16), 0) > 660); }
  line = (p: Point[]) => p.map((q) => q.join(',')).join(' ');
  /** At the corner, or outside it when the handles would cover a small element. */
  handle(c: Corner): Point {
    const f = this.frame()!, p = f[this.corners.indexOf(c)], k = this.scale(), side = Math.min(Math.hypot(f[1][0] - f[0][0], f[1][1] - f[0][1]), Math.hypot(f[3][0] - f[0][0], f[3][1] - f[0][1])) * k, room = mobile ? 64 : 40;
    if (side >= room) return p;
    const m: Point = [(f[0][0] + f[2][0]) / 2, (f[0][1] + f[2][1]) / 2], far = (mobile ? 12 : 8) / k, [u, v] = [p[0] - m[0], p[1] - m[1]];
    return [p[0] + Math.sign(u || (c.includes('w') ? -1 : 1)) * far, p[1] + Math.sign(v || (c.includes('n') ? -1 : 1)) * far];
  }
  /** Above the middle of the upper side, or below the lower one when there is no room. */
  turner(): { from: Point; to: Point } {
    const [a, b, c, d] = this.frame()!, far = 26 / this.scale(), up: Point = [a[0] - d[0], a[1] - d[1]], k = far / (Math.hypot(...up) || 1), top = Math.min(a[1], b[1]) > far * 1.4, from: Point = top ? [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2] : [(c[0] + d[0]) / 2, (c[1] + d[1]) / 2], s = top ? k : -k;
    return { from, to: Math.hypot(...up) > 1e-6 ? [from[0] + up[0] * s, from[1] + up[1] * s] : [from[0], from[1] + (top ? -far : far)] };
  }

  // Pointer
  private spot(e: MouseEvent): Point { const r = this.sheet()!.nativeElement.getBoundingClientRect(), k = this.scale(); return [(e.clientX - r.left) / k, (e.clientY - r.top) / k]; }
  down(e: PointerEvent): void {
    if (e.button !== 0 && e.button !== 1) return;
    const el = this.area()!.nativeElement, t = e.target as Element, finger = e.pointerType === 'touch';
    if (t === el && (e.offsetX > el.clientWidth || e.offsetY > el.clientHeight)) return; // The scroll bars.
    e.preventDefault(); (document.activeElement as HTMLElement | null)?.blur?.();
    el.setPointerCapture(e.pointerId);
    this.fingers.set(e.pointerId, [e.clientX, e.clientY]);
    if (this.fingers.size === 2) { this.stop(); const [a, b] = [...this.fingers.values()]; this.spread = { distance: Math.hypot(a[0] - b[0], a[1] - b[1]), zoom: this.zoom() }; return; }
    if (this.fingers.size > 2) return;
    const id = Number(t.closest('[data-id]')?.getAttribute('data-id') ?? NaN), item = this.s.items().find((i) => i.id === id), corner = t.getAttribute('data-corner') as Corner | null, add = e.ctrlKey || e.metaKey || e.shiftKey;
    const g: Gesture = { kind: 'area', from: this.spot(e), screen: [e.clientX, e.clientY], scroll: [el.scrollLeft, el.scrollTop], moving: false, box: this.s.box(), id: item?.id, add };
    if (e.button === 1) g.kind = 'pan';
    else if (corner) { g.kind = 'size'; g.corner = corner; }
    else if (t.hasAttribute('data-turn')) g.kind = 'turn';
    else if (item && !add && this.s.selected().has(id)) g.kind = 'move';
    // The background stays where it is until it has been selected, so that an area can be drawn over it.
    else if (item && !(this.s.fills(item) && item === this.s.background())) { if (!add) { this.s.select(id); g.id = undefined; } g.kind = add ? 'area' : 'move'; g.box = this.s.box(); }
    else if (finger) g.kind = 'pan';
    this.gesture = g;
  }
  move(e: PointerEvent): void {
    const el = this.area()!.nativeElement;
    if (this.fingers.has(e.pointerId)) this.fingers.set(e.pointerId, [e.clientX, e.clientY]);
    if (this.spread && this.fingers.size === 2) { const [a, b] = [...this.fingers.values()]; this.zoomTo((this.spread.zoom * Math.hypot(a[0] - b[0], a[1] - b[1])) / this.spread.distance, [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2]); return; }
    const g = this.gesture;
    if (!g) { if (e.pointerType === 'mouse') this.hovered.set(Number((e.target as Element).closest('[data-id]')?.getAttribute('data-id') ?? NaN) || undefined); return; }
    if (!g.moving && Math.hypot(e.clientX - g.screen[0], e.clientY - g.screen[1]) < (e.pointerType === 'touch' ? 8 : 4)) return;
    g.moving = true; this.hovered.set(undefined);
    const p = this.spot(e), b = g.box;
    if (g.kind === 'pan') { el.scrollLeft = g.scroll[0] - (e.clientX - g.screen[0]); el.scrollTop = g.scroll[1] - (e.clientY - g.screen[1]); return; }
    if (g.kind === 'area') { this.marquee.set({ x: Math.min(p[0], g.from[0]), y: Math.min(p[1], g.from[1]), width: Math.abs(p[0] - g.from[0]), height: Math.abs(p[1] - g.from[1]) }); return; }
    if (!b) return;
    const middle: Point = [b.x + b.width / 2, b.y + b.height / 2];
    if (g.kind === 'move') { let [dx, dy] = [p[0] - g.from[0], p[1] - g.from[1]]; if (e.shiftKey) { if (Math.abs(dx) > Math.abs(dy)) dy = 0; else dx = 0; } this.live.set(shift(dx, dy)); }
    else if (g.kind === 'turn') {
      let angle = Math.atan2(p[1] - middle[1], p[0] - middle[0]) - Math.atan2(g.from[1] - middle[1], g.from[0] - middle[0]); const step = Math.PI / 12;
      if (e.shiftKey) angle = Math.round(angle / step) * step;
      this.live.set(turned(angle, middle));
    } else {
      // The opposite corner stays, and the shape keeps its proportions.
      const west = g.corner!.includes('w'), north = g.corner!.includes('n'), fixed: Point = [west ? b.x + b.width : b.x, north ? b.y + b.height : b.y], across: Point = [west ? -b.width : b.width, north ? -b.height : b.height], long = across[0] ** 2 + across[1] ** 2;
      this.live.set(scaled(Math.max(0.02, long ? ((p[0] - fixed[0]) * across[0] + (p[1] - fixed[1]) * across[1]) / long : 1), fixed));
    }
  }
  up(e: PointerEvent): void {
    this.fingers.delete(e.pointerId);
    if (this.spread) { if (!this.fingers.size) this.spread = undefined; return; }
    const g = this.gesture, m = this.live(), area = this.marquee(); this.stop();
    if (!g || e.type === 'pointercancel') return;
    if (!g.moving) { if (g.kind === 'pan' && e.button === 1) return; if (g.id !== undefined) { if (g.add || g.kind !== 'move') this.s.select(g.id, g.add); } else if (g.kind === 'area' || g.kind === 'pan') { if (!g.add) this.s.choose([]); } return; }
    if (g.kind === 'area' && area) this.s.choose([...(g.add ? this.s.selected() : []), ...this.s.within(area)]);
    else if (g.kind === 'move' || g.kind === 'size' || g.kind === 'turn') this.s.transform(m, { move: 'move', size: 'resize', turn: 'rotate' }[g.kind]);
  }
  /** A double click reaches into a group. The event itself goes to the area, which holds the pointer. */
  double(e: MouseEvent): void { const id = Number(document.elementFromPoint(e.clientX, e.clientY)?.closest('[data-id]')?.getAttribute('data-id') ?? NaN); if (id) this.s.select(id, false, true); }
  private stop(): void { this.gesture = undefined; this.live.set(UNMOVED); this.marquee.set(undefined); }

  // View
  @HostListener('window:resize') fit(): void {
    const el = this.area()?.nativeElement, s = this.s.size(), margin = mobile ? 28 : MARGIN;
    if (el && s) this.fitted.set(Math.max(0.01, Math.min(8, (el.clientWidth - margin) / s.width, (el.clientHeight - margin) / s.height)));
  }
  /** What lies at `at` on the screen, or else in the middle, stays there. */
  zoomTo(z: number, at?: Point): void {
    const el = this.area()?.nativeElement, sheet = this.sheet()?.nativeElement, next = Math.min(MAX_ZOOM, Math.max(0.5, z));
    if (!el || !sheet || next === this.zoom()) return;
    const r = el.getBoundingClientRect(), [x, y] = at ?? [r.left + r.width / 2, r.top + r.height / 2], was = sheet.getBoundingClientRect(), fx = (x - was.left) / was.width, fy = (y - was.top) / was.height;
    this.zoom.set(next); this.changes.detectChanges();
    const now = sheet.getBoundingClientRect(); el.scrollLeft += now.left + fx * now.width - x; el.scrollTop += now.top + fy * now.height - y;
  }
  wheel(e: WheelEvent): void { if (e.ctrlKey) { e.preventDefault(); this.zoomTo(this.zoom() * (e.deltaY < 0 ? 1.2 : 1 / 1.2), [e.clientX, e.clientY]); } }

  @HostListener('document:keydown', ['$event']) key(e: KeyboardEvent): void {
    if (!this.s.file() || document.querySelector('dialog[open]') || (e.target as HTMLElement).matches('input:not([type=range]), textarea, select')) return;
    const k = e.key.toLowerCase(), run = (f: () => void) => { e.preventDefault(); f(); }, has = this.s.chosen().length > 0;
    if (e.ctrlKey) {
      if (k === 'z' && !e.shiftKey) run(() => this.s.undo()); else if (k === 'y' || k === 'z') run(() => this.s.redo()); else if (k === 's') run(() => this.openSave()); else if (k === 'a') run(() => this.s.all());
      else if (k === 'd') run(() => this.s.duplicate()); else if (k === 'g') run(() => (e.shiftKey ? this.s.ungroup() : this.s.group()));
      else if (k === ']' || k === '[') run(() => this.s.order(k === ']')); else if (k === '+' || k === '=') run(() => this.zoomTo(this.zoom() * 1.25)); else if (k === '-') run(() => this.zoomTo(this.zoom() / 1.25)); else if (k === '0') run(() => this.zoom.set(1));
    } else if (!e.altKey && has) {
      if (k === 'delete' || k === 'backspace') run(() => this.s.remove()); else if (k === 'escape') run(() => this.s.choose([]));
      else if (k.startsWith('arrow') && !(e.target as HTMLElement).matches('input')) run(() => { const d = (e.shiftKey ? 10 : 1) / this.scale(); this.s.transform(shift(k === 'arrowleft' ? -d : k === 'arrowright' ? d : 0, k === 'arrowup' ? -d : k === 'arrowdown' ? d : 0), 'move', `nudge ${[...this.s.selected()].join()}`); });
    }
  }

  // Panel
  row(e: MouseEvent, id: number): void { this.s.select(id, e.ctrlKey || e.metaKey || e.shiftKey, true); }
  pickGroup(e: MouseEvent, items: LogoItem[]): void { const ids = items.map((i) => i.id); this.s.choose(e.ctrlKey || e.metaKey || e.shiftKey ? [...this.s.selected(), ...ids] : ids); }
  visible = (items: LogoItem[]) => items.some((i) => !i.hidden);
  toggle(items: LogoItem[]): void { this.s.show(items.map((i) => i.id), !this.visible(items)); }
  /** Brings the chosen element into view in the list, as it may have been chosen in the picture. */
  private showRow(): void { const [id] = this.s.selected(); if (id) setTimeout(() => document.querySelector(`[data-row="${id}"]`)?.scrollIntoView({ block: 'nearest' })); }
  rename(id: number, value: string): void { if (this.renaming() !== id) return; this.renaming.set(undefined); this.s.rename(id, value); }
  startRename(id: number): void { this.renaming.set(id); setTimeout(() => { const el = document.querySelector<HTMLInputElement>('.rename'); el?.focus(); el?.select(); }); }
  typed(at: number, el: HTMLInputElement): void { const v = el.value.trim().replace(/^#?/, '#').replace(/^#(.)(.)(.)$/, '#$1$1$2$2$3$3').toLowerCase(); if (/^#[0-9a-f]{6}$/.test(v)) this.s.recolor(at, v, true); el.value = this.s.colors()[at] ?? el.value; }
  plain(): void { this.s.plain(this.s.chosen().flatMap((i) => colorsOf(i.fill))[0] ?? '#4a45e0'); }

  // Result
  openSave(): void {
    if (!this.s.items().length) return;
    const size = this.s.size()!; this.choice.update((c) => ({ ...c, selected: c.selected && this.s.chosen().length > 0, width: size.width }));
    this.saveAs().show();
  }
  set(change: Partial<SaveChoice>): void {
    this.choice.update((c) => ({ ...c, ...change }));
    // The size follows what is in the picture.
    if (!('format' in change) && !('width' in change)) { const s = this.resultSize(); if (s) this.choice.update((c) => ({ ...c, width: s.width })); }
  }
  height(): number { const s = this.resultSize(); return s ? Math.max(1, Math.round((this.choice().width * s.height) / s.width)) : 0; }
  async save(): Promise<void> {
    const c = this.choice(), file = this.s.file()!, items = this.s.items();
    if (this.saving() || !this.resultSize() || !(c.width >= 1)) return;
    const one = this.one(), target = await api.pickSavePath(`${stem(file.path)} - ${c.selected && one ? one.name.toLowerCase().replace(/[^\p{L}\p{N} ()-]/gu, '').trim() || 'element' : 'edited'}.${c.format}`, file.path);
    if (!target) return;
    this.saving.set(true);
    const job = await this.s.write(c, target).finally(() => this.saving.set(false));
    if (job.status !== 'done') return this.toasts.show('bad', [job.error?.message ?? 'Saving was cancelled.', job.error?.hint].filter(Boolean).join(' '));
    this.saveAs().close();
    if (!c.selected) this.s.markSaved(items);
    this.toasts.show('ok', `Saved “${nameOf(target)}”.`, { label: 'Open', run: () => void api.openPath(target).then((m) => m && this.toasts.show('bad', m)) });
  }
}
