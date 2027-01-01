import { ChangeDetectorRef, Component, ElementRef, HostListener, OnDestroy, afterNextRender, computed, effect, inject, input, signal, untracked, viewChild, Injector } from '@angular/core';
import { Router } from '@angular/router';
import { isPngData, type DrawShape, type FileInfo, type Point, type Signature, type TextRun, type TextStyle } from '../../../../shared/contracts';
import { BASELINE, FONTS, LINE_HEIGHT, drawPath, hasItalic } from '../../../../shared/annotation-shapes';
import { api, compact, mobile } from '../../state/api';
import { imageUrl, nameOf, pageUrl, pathKey, plural, stem } from '../../state/format';
import { Handoff, Toasts } from '../../state/stores';
import { Dialog, DropTarget, Icon, PasswordField } from '../../ui/controls';
import type { IconName } from '../../ui/icons';
import { AnnotateState, Signatures, bounds, heightOf, linesOf, moved, type DrawItem, type ImageItem, type InkItem, type Item, type TextItem } from './annotate-state';
import { family, layout, loadFont, loadSamples, measure } from './fonts';
import { RichText } from './rich-text';
import { styleOf, textOf } from './runs';
import { SignatureDialog } from './signature-dialog';

type Tool = 'select' | 'text' | 'sign' | DrawShape;
type Handle = { id: string; x: number; y: number; cursor: string };
/** `text`: selecting in the text box or in the document, instead of changing an item. */
type Gesture = { from: Point; changed?: boolean } & ({ kind: 'item'; item: Item; handle?: string; isNew?: boolean; /** Selected when a finger went down. */ before?: number } | /** A finger that may still turn out to scroll. */ { kind: 'tap'; act(e: PointerEvent): void } | { kind: 'text' } | { kind: 'document' });
const GAP = 18;

@Component({ selector: 'app-annotate', imports: [Icon, DropTarget, Dialog, PasswordField, RichText, SignatureDialog], templateUrl: './annotate.html', styleUrls: ['../editor/editor.scss', './annotate.scss'] })
export class AnnotatePage implements OnDestroy {
  readonly s = inject(AnnotateState);
  readonly signatures = inject(Signatures);
  /** Opened as “Sign PDF”: the signatures are offered as soon as a document is there. */
  readonly signing = input(false);
  private readonly toasts = inject(Toasts);
  private readonly handoff = inject(Handoff);
  private readonly router = inject(Router);
  private readonly injector = inject(Injector);
  private readonly changes = inject(ChangeDetectorRef);
  private readonly passwordDialog = viewChild.required<Dialog>('pw');
  private readonly discardDialog = viewChild.required<Dialog>('discard');
  private readonly area = viewChild<ElementRef<HTMLElement>>('area');
  private readonly editor = viewChild(RichText);
  readonly mobile = mobile;
  readonly plural = plural; readonly nameOf = nameOf; readonly family = family; readonly FONTS = FONTS; readonly hasItalic = hasItalic;
  readonly fontGroups = [Object.keys(FONTS).filter((f) => !FONTS[f].own), Object.keys(FONTS).filter((f) => FONTS[f].own)];
  readonly fontMenu = signal(false);
  readonly signMenu = signal(false);
  private readonly signDialog = viewChild.required(SignatureDialog);
  /** The signature that the next click puts on a page. */
  readonly stamp = signal<Signature | undefined>(undefined);
  readonly overText = signal(false);
  readonly tools: { id: Tool; label: string; icon: IconName; key: string }[] = [
    { id: 'select', label: 'Select and move', icon: 'cursor', key: 'V' }, { id: 'text', label: 'Text', icon: 'text', key: 'T' },
    { id: 'pen', label: 'Pen', icon: 'pen', key: 'P' }, { id: 'highlighter', label: 'Highlighter', icon: 'highlighter', key: 'H' },
    { id: 'line', label: 'Line', icon: 'line', key: 'L' }, { id: 'arrow', label: 'Arrow', icon: 'arrow', key: 'A' },
    { id: 'rectangle', label: 'Rectangle', icon: 'rectangle', key: 'R' }, { id: 'ellipse', label: 'Ellipse', icon: 'ellipse', key: 'E' },
  ];
  readonly colors = ['#1b1b26', '#d13438', '#0f6cbd', '#107c41'];
  readonly markers = ['#ffe34d', '#9df08b', '#8fdcff', '#ffb3d1'];
  readonly tool = signal<Tool>('select');
  readonly scale = signal(1);
  readonly loading = signal(false);
  readonly saving = signal(false);
  readonly pending = signal<string | undefined>(undefined);
  readonly passwordError = signal('');
  readonly pageNumber = signal(1);
  /** Text being typed. It joins the document when typing ends. */
  readonly draft = signal<TextItem | undefined>(undefined);
  /** The item under the pointer while it is drawn, moved or resized. */
  readonly live = signal<Item | undefined>(undefined);
  private readonly textStyle = signal<TextStyle>({ font: 'sans', size: 14, bold: false, italic: false, color: '#1b1b26' });
  private readonly penStyle = signal({ color: '#d13438', width: 2 });
  private readonly markerStyle = signal({ color: '#ffe34d', width: 16 });
  private gesture?: Gesture;
  private dropPoint?: { page: number; at: Point };
  private afterDiscard?: () => void;

  readonly pages = computed(() => this.s.pdf()?.pages ?? []);
  readonly tops = computed(() => { let y = GAP; return this.pages().map((p) => { const top = y; y += p.height * this.scale() + GAP; return top; }); });
  /** What the options in the toolbar apply to. */
  readonly panel = computed(() => {
    const t = this.draft() ?? this.s.current(), tool = this.tool();
    if (t?.kind === 'text' || (!t && tool === 'text')) { const v = t?.kind === 'text' ? ((this.draft() && this.editor()?.style()) || t.runs[0]) : this.textStyle(); return { kind: 'text' as const, ...styleOf(v) }; }
    if (t?.kind === 'image' || (!t && (tool === 'select' || tool === 'sign'))) return undefined;
    if (t?.kind === 'ink') return { kind: 'draw' as const, marker: false, color: t.color, width: 0, max: 0 };
    const marker = t?.kind === 'draw' ? t.shape === 'highlighter' : tool === 'highlighter';
    const { color, width } = t?.kind === 'draw' ? t : marker ? this.markerStyle() : this.penStyle();
    return { kind: 'draw' as const, marker, color, width, max: marker ? 60 : 20 };
  });

  readonly hint = computed(() => {
    const tool = this.tool();
    if (this.draft()) return mobile ? 'Tap outside the text when done' : 'Press Esc when done';
    if (tool === 'select') return mobile ? 'Hold a word to copy text' : 'Drag over text to copy it';
    return tool === 'sign' ? `${mobile ? 'Tap' : 'Click'} where you want to sign` : tool === 'text' ? `${mobile ? 'Tap' : 'Click'} where the text should start` : 'Drag on the page to draw';
  });

  constructor() { const [f] = this.handoff.take().filter((x) => x.kind === 'pdf'); if (f) this.receive([f]); else if (this.s.pdf()) this.later(() => this.fit());
    effect(() => { if (this.signing()) untracked(() => { if (this.s.pdf()) this.later(() => this.offer()); }); });
  }
  ngOnDestroy(): void { this.commit(); }
  private later(f: () => void): void { afterNextRender(f, { injector: this.injector }); }

  // Opening and closing
  async browse(): Promise<void> { const [f] = await api.pickFiles(['pdf'], false); if (f) this.receive([f]); }
  receive([f]: FileInfo[]): void { if (f.error) this.toasts.show('bad', `“${f.name}”: ${f.error.message}`); else this.guard(() => void this.load(f.path)); }
  async load(path: string, password?: string): Promise<void> {
    this.loading.set(true);
    const error = await this.s.open(path, password);
    this.loading.set(false);
    if (!error) { this.passwordDialog().close(); this.pending.set(undefined); this.choose('select'); this.later(() => { this.fit(); this.area()?.nativeElement.scrollTo(0, 0); if (this.signing()) this.offer(); }); }
    else if (error.code === 'password-required' || error.code === 'password-wrong') { this.pending.set(path); this.passwordError.set(password ? error.message : ''); if (!this.passwordDialog().open()) this.passwordDialog().show(); }
    else this.toasts.show('bad', `“${nameOf(path)}”: ${error.message}`);
  }
  private guard(then: () => void): void { this.commit(); if (this.s.dirty()) { this.afterDiscard = then; setTimeout(() => this.discardDialog().show()); } else then(); }
  confirmDiscard(): void { this.discardDialog().close(); this.afterDiscard?.(); }
  close(): void { this.guard(() => this.s.close()); }
  back(): void { void this.router.navigateByUrl('/'); }

  // View
  url(i: number): string { return pageUrl(this.s.pdf()!.docId, i, Math.min(2000, Math.ceil((this.pages()[i].width * this.scale()) / 400) * 400)); }
  picture = (path: string) => (isPngData(path) ? path : imageUrl(path, 1600));
  /** Follows the window's width until the user picks a zoom level. */
  private fitted = true;
  @HostListener('window:resize') resize(): void { if (this.fitted) this.fit(); }
  fit(): void { const el = this.area()?.nativeElement; if (!el) return; this.zoomTo(Math.min(1.8, (el.clientWidth - (compact() ? 20 : 64)) / Math.max(...this.pages().map((p) => p.width)))); this.fitted = true; }
  zoomTo(scale: number): void {
    const el = this.area()?.nativeElement;
    const middle = el ? (el.scrollTop + el.clientHeight / 2) / el.scrollHeight : 0;
    this.fitted = false;
    this.scale.set(Math.min(6, Math.max(0.2, scale)));
    if (el && el.scrollTop > 0) this.later(() => (el.scrollTop = middle * el.scrollHeight - el.clientHeight / 2));
  }
  wheel(e: WheelEvent): void { if (e.ctrlKey) { e.preventDefault(); this.zoomTo(this.scale() * (e.deltaY < 0 ? 1.12 : 1 / 1.12)); } }
  scrolled(): void { const y = this.area()!.nativeElement.scrollTop + this.area()!.nativeElement.clientHeight / 3; const i = this.tops().findLastIndex((t) => t <= y); this.pageNumber.set(Math.max(0, i) + 1); }
  goTo(n: number): void { const i = Math.min(this.pages().length, Math.max(1, Math.round(n) || 1)) - 1; this.area()!.nativeElement.scrollTo(0, this.tops()[i] - GAP); this.pageNumber.set(i + 1); }

  // Items on screen
  itemsOn(page: number): Item[] {
    const live = this.live(), hidden = this.draft()?.uid, list = this.s.byPage().get(page) ?? [];
    if (live?.page !== page && !list.some((i) => i.uid === hidden)) return list;
    const shown = list.filter((i) => i.uid !== hidden).map((i) => (i.uid === live?.uid ? live : i));
    return live?.page === page && !list.some((i) => i.uid === live.uid) ? [...shown, live] : shown;
  }
  isMarker = (i: Item): i is DrawItem & { shape: 'highlighter' } => i.kind === 'draw' && i.shape === 'highlighter';
  path = (i: DrawItem) => drawPath(i.shape, i.points, i.width);
  parts(t: TextItem): (TextRun & { x: number; y: number })[] {
    let y = t.y;
    return linesOf(t).flatMap((line) => {
      const h = heightOf(line), baseline = y + (h / LINE_HEIGHT) * BASELINE;
      let x = t.x;
      y += h;
      return line.map((r) => { const part = { ...r, x, y: baseline }; x += measure(r); return part; });
    });
  }
  box = bounds;
  readonly frame = computed(() => {
    const c = this.draft() ?? this.s.current();
    if (!c) return undefined;
    const item = this.live()?.uid === c.uid ? this.live()! : c, b = bounds(item), pad = item.kind === 'draw' ? item.width / 2 + 2 : item.kind === 'text' ? 3 : 0;
    const r = { x: b.x - pad, y: b.y - pad, width: b.width + 2 * pad, height: b.height + 2 * pad };
    let handles: Handle[];
    if (this.draft()) handles = [];
    else if (item.kind === 'text') handles = [{ id: 'width', x: r.x + r.width, y: r.y + r.height / 2, cursor: 'ew-resize' }];
    else if (item.kind === 'draw' && (item.shape === 'line' || item.shape === 'arrow')) handles = [['start', item.points[0]], ['end', item.points.at(-1)!]].map(([id, p]) => ({ id: id as string, x: +p[0], y: +p[1], cursor: 'crosshair' }));
    else handles = ['nw', 'ne', 'se', 'sw'].map((id) => ({ id, x: id.includes('w') ? r.x : r.x + r.width, y: id.includes('n') ? r.y : r.y + r.height, cursor: `${id}-resize` }));
    return { page: item.page, ...r, handles, grip: item.kind === 'text', typing: !!this.draft() };
  });

  // Pointer
  private point(e: MouseEvent, page: Element): Point { const r = page.getBoundingClientRect(); return [(e.clientX - r.left) / this.scale(), (e.clientY - r.top) / this.scale()]; }
  /** The finger or mouse that began the gesture. Others, like the palm of a hand, do not take part. */
  private pointer = 0;
  down(e: PointerEvent, page: number): void {
    if (e.button !== 0 || (this.gesture && e.pointerId !== this.pointer)) return;
    this.pointer = e.pointerId;
    this.commit();
    this.s.texts.unselect();
    const svg = e.currentTarget as SVGSVGElement, target = e.target as Element, at = this.point(e, svg), tool = this.tool();
    const uid = Number(target.closest('[data-uid]')?.getAttribute('data-uid')), handle = target.getAttribute('data-handle'), grip = target.hasAttribute('data-grip'), before = this.s.selected();
    e.preventDefault(); (document.activeElement as HTMLElement | null)?.blur();
    const finger = e.pointerType === 'touch', type = () => this.type({ uid: this.s.uid(), page, kind: 'text', x: at[0], y: at[1] - this.textStyle().size * 0.6, width: 0, runs: [{ ...this.textStyle(), text: '' }] });
    // A finger may be about to scroll, and the screen keyboard only opens after a finished tap.
    if (tool === 'text' || tool === 'sign') { const act = tool === 'text' ? type : () => this.sign(page, at); if (finger) this.gesture = { kind: 'tap', from: at, act }; else act(); return; }
    if (tool === 'select') {
      const item = handle || grip ? this.s.current() : this.s.items().find((i) => i.uid === uid);
      this.s.selected.set(item?.uid);
      if (!item) { if (finger) return; this.s.texts.begin(page, at); this.gesture = { kind: 'document', from: at }; }
      // Text that is already selected behaves like any text: click to place the caret, drag to select a part. Its frame moves it.
      else if (item.kind === 'text' && item.uid === before && !handle && !grip && !finger) { this.type(item, e); this.gesture = { kind: 'text', from: at }; }
      else this.gesture = { kind: 'item', item, from: at, handle: handle ?? undefined, before: finger ? before : undefined };
    } else {
      this.s.selected.set(undefined);
      const item: DrawItem = { uid: this.s.uid(), page, kind: 'draw', shape: tool, points: [at], ...(tool === 'highlighter' ? this.markerStyle() : this.penStyle()) };
      this.gesture = { kind: 'item', item, from: at, isNew: true };
      this.live.set(item);
    }
    svg.setPointerCapture(e.pointerId);
  }
  move(e: PointerEvent, page: number): void {
    if (this.gesture && e.pointerId !== this.pointer) return;
    const g = this.gesture, svg = e.currentTarget as Element, at = this.point(e, svg);
    if (!g) { this.overText.set(this.tool() === 'select' && this.s.texts.over(page, at)); return; }
    if (g.kind === 'tap') { if (Math.hypot(at[0] - g.from[0], at[1] - g.from[1]) * this.scale() > 12) this.gesture = undefined; return; }
    if (g.kind === 'text') return this.editor()?.extendTo(e.clientX, e.clientY);
    if (g.kind === 'document') {
      if (!g.changed && Math.hypot(at[0] - g.from[0], at[1] - g.from[1]) * this.scale() < 3) return;
      if (!g.changed && !this.s.texts.allowed(page)) this.toasts.show('info', 'The author of this PDF does not allow copying its text.');
      g.changed = true;
      return this.s.texts.extend(at);
    }
    const size = this.pages()[g.item.page];
    if (g.isNew) {
      const item = this.live() as DrawItem;
      if (item.shape !== 'pen' && item.shape !== 'highlighter') { this.live.set({ ...item, points: [g.from, at] }); return; }
      const points = [...item.points];
      for (const c of e.getCoalescedEvents().length ? e.getCoalescedEvents() : [e]) { const p = this.point(c, svg), last = points.at(-1)!; if (Math.hypot(p[0] - last[0], p[1] - last[1]) > 1.2 / this.scale()) points.push(p); }
      this.live.set({ ...item, points });
      return;
    }
    const dx = at[0] - g.from[0], dy = at[1] - g.from[1];
    if (!g.changed && Math.hypot(dx, dy) * this.scale() < 3) return;
    g.changed = true;
    this.live.set(g.handle ? this.resized(g.item, g.handle, at) : this.inside(moved(g.item, dx, dy), size));
  }
  up(e: PointerEvent): void {
    if (e.pointerId !== this.pointer) return;
    const g = this.gesture, item = this.live();
    this.gesture = undefined; this.live.set(undefined);
    if (g?.kind === 'tap') { if (e.type !== 'pointercancel') g.act(e); return; }
    // Scrolling that began on an item must not leave it selected: the next one would move it.
    if (g?.kind === 'item' && !g.isNew && !item && 'before' in g && e.pointerType === 'touch') {
      if (e.type === 'pointercancel') this.s.selected.set(g.before); else if (g.item.kind === 'text' && g.before === g.item.uid && !g.handle) this.type(g.item, e);
      return;
    }
    if (g?.kind === 'document' && g.changed && e.type !== 'pointercancel') this.s.texts.extend(this.point(e, e.currentTarget as Element));
    if (g?.kind !== 'item' || !item || e.type === 'pointercancel') return;
    if (!g.isNew) { if (g.changed) this.s.put(item, g.handle ? 'resize' : 'move'); return; }
    const shape = (item as DrawItem).shape, b = bounds(item), free = shape === 'pen' || shape === 'highlighter';
    if (!free && Math.max(b.width, b.height) < 3) return;
    this.s.put(item, shape);
    // A shape is usually adjusted right away; pen strokes come in series.
    if (!free) { this.tool.set('select'); this.s.selected.set(item.uid); }
  }
  /** Keeps the middle of the item on the page, so it can always be reached. */
  private inside<T extends Item>(i: T, page: { width: number; height: number }): T {
    const b = bounds(i), cx = b.x + b.width / 2, cy = b.y + b.height / 2;
    return moved(i, Math.min(page.width, Math.max(0, cx)) - cx, Math.min(page.height, Math.max(0, cy)) - cy);
  }
  private resized(i: Item, handle: string, at: Point): Item {
    if (i.kind === 'text') return { ...i, width: Math.max(i.runs[0].size, at[0] - i.x) };
    if (i.kind === 'draw' && handle === 'start') return { ...i, points: [at, i.points.at(-1)!] };
    if (i.kind === 'draw' && handle === 'end') return { ...i, points: [i.points[0], at] };
    const b = bounds(i), [west, north] = [handle.includes('w'), handle.includes('n')];
    const fx = west ? b.x + b.width : b.x, fy = north ? b.y + b.height : b.y;
    let w = Math.max(4, west ? fx - at[0] : at[0] - fx), h = Math.max(4, north ? fy - at[1] : at[1] - fy);
    if (i.kind === 'image' || i.kind === 'ink') { const k = Math.max(w / b.width, h / b.height); w = b.width * k; h = b.height * k; return { ...i, x: west ? fx - w : fx, y: north ? fy - h : fy, width: w, height: h }; }
    const kx = b.width ? w / b.width : 1, ky = b.height ? h / b.height : 1;
    return { ...i, points: i.points.map(([x, y]): Point => [fx + (x - fx) * kx, fy + (y - fy) * ky]) };
  }

  /** Holding a finger on a word selects it, as everywhere on Android. */
  hold(e: MouseEvent, page: number): void {
    if (!mobile) return;
    e.preventDefault();
    if (this.tool() === 'select' && !this.s.current() && !this.draft()) this.s.texts.word(page, this.point(e, e.currentTarget as Element));
  }
  /** Two fingers zoom and move the page. The spot between them stays under them. */
  private fingers?: { distance: number; scale: number; page: number; x: number; y: number };
  private between(t: TouchList): { x: number; y: number; distance: number } { const [a, b] = [t[0], t[1]]; return { x: (a.clientX + b.clientX) / 2, y: (a.clientY + b.clientY) / 2, distance: Math.max(1, Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY)) }; }
  pinchStart(e: TouchEvent): void {
    // A finger on the selected item moves it, and with a pen tool it draws. Anywhere else it scrolls. (Parts of a drawing cannot say this in CSS.)
    // After a quick stroke that the browser takes for a flick, the next tap would be lost.
    const g = this.gesture;
    if (e.touches.length === 1 && e.cancelable && g?.kind === 'item' && (g.isNew || g.handle || g.before === g.item.uid)) e.preventDefault();
    if (e.touches.length !== 2) return;
    this.gesture = undefined; this.live.set(undefined);
    const c = this.between(e.touches), sheets = [...this.area()!.nativeElement.querySelectorAll('.page')], page = Math.max(0, sheets.findLastIndex((p) => p.getBoundingClientRect().top <= c.y)), r = sheets[page].getBoundingClientRect();
    this.fingers = { distance: c.distance, scale: this.scale(), page, x: (c.x - r.left) / r.width, y: (c.y - r.top) / r.height };
  }
  pinch(e: TouchEvent): void {
    const f = this.fingers, el = this.area()!.nativeElement;
    if (!f || e.touches.length !== 2) return;
    if (e.cancelable) e.preventDefault();
    const c = this.between(e.touches);
    this.fitted = false;
    this.scale.set(Math.min(6, Math.max(0.2, (f.scale * c.distance) / f.distance)));
    this.changes.detectChanges();
    const r = el.querySelectorAll('.page')[f.page].getBoundingClientRect();
    el.scrollBy(r.left + f.x * r.width - c.x, r.top + f.y * r.height - c.y);
  }
  pinchEnd(e: TouchEvent): void { if (e.touches.length < 2) this.fingers = undefined; }

  // Text
  private type(item: TextItem, at?: MouseEvent): void {
    this.s.selected.set(undefined); this.draft.set(item);
    // Shown and focused within the click itself. Later, the first letters typed would act as tool shortcuts.
    this.changes.detectChanges();
    this.editor()!.begin(item.runs, at?.clientX, at?.clientY);
  }
  /** The first click selects the text, the second starts editing: a double click then marks the word. */
  double(e: MouseEvent, page: number): void {
    if (this.tool() !== 'select') return;
    if (this.draft()) this.editor()!.selectWord(); else if (!this.s.current()) this.s.texts.word(page, this.point(e, e.currentTarget as Element));
  }
  room = (t: TextItem) => Math.max(t.runs[0].size * 2, this.pages()[t.page].width - t.x - 6);
  /** Ends typing. Text that would run off the page gets a fixed width, so it breaks into lines. */
  commit(): void {
    this.editor()?.flush();
    const t = this.draft();
    if (!t) return;
    this.draft.set(undefined);
    const before = this.s.items().find((i) => i.uid === t.uid), room = this.room(t);
    if (!textOf(t.runs).trim()) { if (before) this.s.remove(t.uid); return; }
    const item = { ...t };
    if (!item.width && layout(item.runs, 0).some((l) => l.reduce((n, r) => n + measure(r), 0) > room)) item.width = room;
    if (JSON.stringify(item) !== JSON.stringify(before)) this.s.put(item, before ? 'edit text' : 'text');
    this.tool.set('select'); this.s.selected.set(item.uid);
  }
  typed(runs: TextRun[]): void { const d = this.draft(); if (d) this.draft.set({ ...d, runs }); }
  finish(how: 'commit' | 'save'): void { this.commit(); if (how === 'save') void this.save(); }

  // Signatures
  /** Lists the saved signatures, or makes the first one. */
  async openSign(): Promise<void> {
    this.commit(); this.fontMenu.set(false);
    await this.signatures.loaded;
    if (this.signMenu()) this.signMenu.set(false); else if (this.signatures.list().length) this.signMenu.set(true); else this.newSignature();
  }
  private offer(): void { this.signMenu.set(false); void this.openSign(); }
  newSignature(): void { this.signMenu.set(false); this.signDialog().show(); }
  use(s: Signature, keep = false): void { if (keep) this.signatures.add(s); this.signMenu.set(false); this.choose('sign'); this.stamp.set(s); }
  stampPath = (s: Signature) => (s.kind === 'ink' ? s.path : '');
  /** Puts the signature where the user clicked, resting on that point like on a line. */
  private sign(page: number, [x, y]: Point): void {
    const s = this.stamp(), size = this.pages()[page];
    if (!s) return;
    const k = Math.min((size.width * 0.3) / s.width, (size.height * 0.1) / s.height), width = s.width * k, height = s.height * k;
    const place = { uid: this.s.uid(), page, x: x - width / 2, y: y - height * 0.8, width, height };
    const item: ImageItem | InkItem = s.kind === 'ink' ? { ...place, kind: 'ink', path: s.path, size: [s.width, s.height], color: s.color } : { ...place, kind: 'image', path: s.image };
    this.s.put(this.inside(item, size), 'signature'); this.choose('select'); this.s.selected.set(item.uid);
  }

  // Toolbar
  choose(tool: Tool): void { this.commit(); this.tool.set(tool); if (tool !== 'sign') this.stamp.set(undefined); this.s.texts.unselect(); if (tool !== 'select') this.s.selected.set(undefined); }
  /** Applies to the selected part while typing, and to the whole item otherwise. `stay`: the keyboard stays in the toolbar's field. */
  style(patch: Partial<TextStyle & { width: number }>, stay = false): void {
    const p = this.panel(), current = this.s.current();
    if (!p) return;
    (p.kind === 'text' ? this.textStyle : p.marker ? this.markerStyle : this.penStyle).update((v: any) => ({ ...v, ...patch }));
    if (this.draft()) this.editor()!.apply(patch, !stay);
    else if (current?.kind === 'text') this.s.put({ ...current, runs: current.runs.map((r) => ({ ...r, ...patch })) }, 'style', `${current.uid} ${Object.keys(patch)}`);
    else if (current) this.s.put({ ...current, ...patch } as Item, 'style', `${current.uid} ${Object.keys(patch)}`);
  }
  openFonts(): void { void loadSamples(); this.signMenu.set(false); this.fontMenu.set(!this.fontMenu()); }
  async setFont(font: string): Promise<void> { this.fontMenu.set(false); await loadFont(font); this.style({ font, ...(hasItalic(font) ? {} : { italic: false }) }); }
  @HostListener('document:click') closeMenu(): void { this.fontMenu.set(false); this.signMenu.set(false); }
  setSize(value: string): void { const n = Number(value); if (n >= 4 && n <= 400) this.style({ size: n }, true); }
  async addImage(): Promise<void> { this.commit(); const [f] = await api.pickFiles(['image'], false); if (f) await this.place([f]); }
  over(e: DragEvent, page: number): void { this.dropPoint = { page, at: this.point(e, e.currentTarget as Element) }; }
  async place(files: FileInfo[]): Promise<void> {
    const drop = this.dropPoint; this.dropPoint = undefined; this.commit();
    for (const [n, f] of files.entries()) {
      if (f.error) { this.toasts.show('bad', `“${f.name}”: ${f.error.message}`); continue; }
      const picture = Object.assign(new Image(), { src: this.picture(f.path) });
      try { await picture.decode(); } catch { this.toasts.show('bad', `“${f.name}”: this image could not be read.`); continue; }
      const page = drop?.page ?? this.pageNumber() - 1, size = this.pages()[page];
      const k = Math.min((size.width * 0.4) / picture.naturalWidth, (size.height * 0.4) / picture.naturalHeight, 0.75), width = picture.naturalWidth * k, height = picture.naturalHeight * k;
      const [cx, cy] = drop?.at ?? this.middle(page);
      const item: ImageItem = { uid: this.s.uid(), page, kind: 'image', path: f.path, width, height, x: cx - width / 2 + n * 14, y: cy - height / 2 + n * 14 };
      this.s.put(this.inside(item, size), 'image'); this.tool.set('select'); this.s.selected.set(item.uid);
    }
  }
  /** Middle of the visible part of a page. */
  private middle(page: number): Point {
    const el = this.area()!.nativeElement, p = this.pages()[page], top = this.tops()[page], k = this.scale();
    const from = Math.max(0, el.scrollTop - top), to = Math.min(p.height * k, el.scrollTop + el.clientHeight - top);
    return [p.width / 2, (from + Math.max(from, to)) / 2 / k];
  }
  remove(): void { const c = this.s.current(); if (c) this.s.remove(c.uid); }
  duplicate(): void { const c = this.s.current(); if (c) this.s.duplicate(c); }
  undo(): void { this.commit(); this.s.undo(); }
  redo(): void { this.commit(); this.s.redo(); }

  @HostListener('document:copy', ['$event']) copy(e: ClipboardEvent): void {
    const text = this.s.texts.text();
    if (!text || !this.s.pdf() || (e.target as Element).closest?.('input, textarea, [contenteditable]')) return;
    e.preventDefault(); e.clipboardData!.setData('text/plain', text);
    this.toasts.show('ok', 'Text copied');
  }
  copyText(): void { document.execCommand('copy'); }

  private signed = () => this.s.items().some((i) => i.kind === 'ink' || (i.kind === 'image' && isPngData(i.path)));
  async save(): Promise<void> {
    this.commit();
    const { path } = this.s.pdf()!;
    if (!this.s.items().length || this.saving()) return;
    const target = await api.pickSavePath(`${stem(path)} - ${this.signed() ? 'signed' : 'annotated'}.pdf`, path);
    if (!target) return;
    this.saving.set(true);
    const written = this.s.items(), job = await this.s.write(target);
    this.saving.set(false);
    if (job.status !== 'done') return this.toasts.show('bad', [job.error?.message ?? 'Saving was cancelled.', job.error?.hint].filter(Boolean).join(' '));
    this.toasts.show('ok', [`Saved “${nameOf(target)}”.`, ...job.result!.notes].join(' '), { label: 'Open', run: () => void api.openPath(target) });
    // The original was replaced and now contains the additions: continue from the new file.
    if (pathKey(path) === pathKey(target)) await this.s.open(target); else if (this.s.items() === written) this.s.markSaved();
  }

  @HostListener('document:keydown', ['$event']) key(e: KeyboardEvent): void {
    if (!this.s.pdf() || document.querySelector('dialog[open]') || (e.target as HTMLElement).matches('input, textarea, select, [contenteditable]')) return;
    const k = e.key.toLowerCase(), c = this.s.current();
    const run = (f: () => void) => { e.preventDefault(); f(); };
    if (e.ctrlKey) {
      if (k === 'z' && !e.shiftKey) run(() => this.undo()); else if (k === 'y' || k === 'z') run(() => this.redo());
      else if (k === 's') run(() => void this.save()); else if (k === 'd') run(() => this.duplicate());
      else if (k === 'a') run(() => { this.choose('select'); this.s.selected.set(undefined); this.s.texts.all(this.pageNumber() - 1); });
      else if (k === '+' || k === '=') run(() => this.zoomTo(this.scale() * 1.25)); else if (k === '-') run(() => this.zoomTo(this.scale() / 1.25)); else if (k === '0') run(() => this.fit());
    } else if (k === 'delete' || k === 'backspace') run(() => this.remove());
    else if (k === 'escape') run(() => (this.fontMenu() || this.signMenu() ? this.closeMenu() : c ? this.s.selected.set(undefined) : this.choose('select')));
    else if (k === 'enter' && c?.kind === 'text' && !(e.target as HTMLElement).closest('.toolbar')) run(() => this.type(c));
    else if (c && k.startsWith('arrow')) run(() => {
      const d = e.shiftKey ? 10 : 1, [dx, dy] = { arrowleft: [-d, 0], arrowright: [d, 0], arrowup: [0, -d], arrowdown: [0, d] }[k]!;
      this.s.put(this.inside(moved(c, dx, dy), this.pages()[c.page]), 'move', `${c.uid} nudge`);
    });
    else if (k === 's' && !e.altKey) run(() => void this.openSign());
    else if (!e.altKey) { const t = this.tools.find((x) => x.key.toLowerCase() === k); if (t) run(() => this.choose(t.id)); }
  }
}
