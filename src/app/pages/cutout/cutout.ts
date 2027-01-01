import { Component, ElementRef, HostListener, OnDestroy, computed, effect, inject, signal, untracked, viewChild } from '@angular/core';
import { Router } from '@angular/router';
import type { BrushStroke, FileInfo, JobError, Point, RemoveBackgroundOptions } from '../../../../shared/contracts';
import { api } from '../../state/api';
import { bytes, imageUrl, nameOf, plural, stem } from '../../state/format';
import { Handoff, Toasts } from '../../state/stores';
import { toolById } from '../../state/tools';
import { Dialog, DropTarget, Icon, Segmented, Switch, type Choice } from '../../ui/controls';
import { CutoutState, type Photo } from './cutout-state';

type Brush = 'erase' | 'restore';
const MARGIN = 48;

@Component({ selector: 'app-cutout', imports: [Icon, DropTarget, Dialog, Segmented, Switch], templateUrl: './cutout.html', styleUrl: './cutout.scss' })
export class CutoutPage implements OnDestroy {
  readonly s = inject(CutoutState);
  private readonly toasts = inject(Toasts);
  private readonly router = inject(Router);
  private readonly canvas = viewChild<ElementRef<HTMLCanvasElement>>('canvas');
  private readonly area = viewChild<ElementRef<HTMLElement>>('area');
  readonly formats = toolById('remove-background')!.formats;
  readonly bytes = bytes; readonly plural = plural; readonly imageUrl = imageUrl; readonly nameOf = nameOf;
  readonly backgrounds: Choice<RemoveBackgroundOptions['background']>[] = [{ value: 'none', label: 'None' }, { value: 'color', label: 'Colour' }, { value: 'image', label: 'Picture' }];
  readonly fileTypes = computed((): Choice<RemoveBackgroundOptions['format']>[] => [{ value: 'png', label: 'PNG' }, { value: 'webp', label: 'WebP' }, ...(this.s.look().background === 'none' ? [] : [{ value: 'jpg' as const, label: 'JPG' }])]);
  readonly colors = ['#ffffff', '#000000', '#e9e9f0', '#bfe3ff', '#ffd9b8'];

  readonly busy = signal(false);
  readonly saving = signal(false);
  readonly problem = signal<JobError | undefined>(undefined);
  /** Size of the picture on the canvas, when there is one. */
  readonly size = signal<{ width: number; height: number } | undefined>(undefined);
  readonly compare = signal(false);
  readonly brush = signal<Brush | undefined>(undefined);
  /** Width of the brush on screen, so that zooming in makes it finer. */
  readonly thickness = signal(40);
  readonly pointer = signal<Point | undefined>(undefined);
  readonly zoom = signal(1);
  private readonly fitted = signal(1);
  readonly scale = computed(() => this.fitted() * this.zoom());
  readonly behind = computed(() => { const l = this.s.look(); return l.background === 'image' && l.imagePath ? `url("${imageUrl(l.imagePath, 1600)}") center / cover` : l.background === 'color' ? l.color : ''; });

  /** Brush work that is not in any saved file. */
  readonly touched = computed(() => this.s.photos().some((p) => p.strokes.length > 0 && p.strokes !== p.kept));
  private cut?: ImageBitmap;
  private photo?: HTMLImageElement;
  /** The cut-out with all finished strokes. The stroke in progress is drawn over it. */
  private readonly finished = document.createElement('canvas');
  private readonly layer = document.createElement('canvas');
  private stroke?: BrushStroke;
  private load = 0;

  constructor() {
    this.receive(inject(Handoff).take());
    effect(() => { const uid = this.s.selected(), ready = this.s.model()?.status === 'ready'; untracked(() => void this.show(uid && ready ? this.s.current() : undefined)); });
    effect(() => { const strokes = this.s.current()?.strokes; if (this.size() && this.canvas()) untracked(() => this.draw(strokes ?? [])); });
  }
  ngOnDestroy(): void { this.load++; this.cut?.close(); }

  back(): void { void this.router.navigateByUrl('/'); }
  receive(files: FileInfo[]): void {
    for (const f of files) if (f.error) this.toasts.show('bad', `“${f.name}”: ${f.error.message}`);
    this.s.add(files);
  }
  async browse(): Promise<void> { this.receive(await api.pickFiles(['image'], true)); }
  async download(): Promise<void> { this.s.model.set(await api.downloadModel()); }
  cancel(): void { void api.cancelModel(); }
  percent = (m: { received: number; size: number }) => Math.floor((m.received / m.size) * 100);

  // The picture
  private async show(p: Photo | undefined): Promise<void> {
    const load = ++this.load;
    this.size.set(undefined); this.problem.set(undefined); this.compare.set(false); this.zoom.set(1); this.stroke = undefined;
    this.cut?.close(); this.cut = undefined;
    this.busy.set(!!p);
    if (!p) return;
    const photo = Object.assign(new Image(), { src: imageUrl(p.file.path, 1600) });
    const [answer] = await Promise.all([api.cutOut(p.file.path), photo.decode().catch(() => {})]);
    if (load !== this.load) return;
    if (!answer.ok) { this.busy.set(false); this.problem.set(answer.error); return; }
    const cut = await createImageBitmap(new Blob([answer.value as Uint8Array<ArrayBuffer>], { type: 'image/webp' }));
    if (load !== this.load) return cut.close();
    this.cut = cut; this.photo = photo;
    for (const c of [this.finished, this.layer]) { c.width = cut.width; c.height = cut.height; }
    this.busy.set(false);
    this.size.set({ width: cut.width, height: cut.height });
    this.fit();
  }
  retry(): void { void this.show(this.s.current()); }
  private draw(strokes: BrushStroke[]): void {
    if (!this.cut) return;
    const c = this.finished.getContext('2d')!;
    c.globalCompositeOperation = 'copy';
    c.drawImage(this.cut, 0, 0);
    for (const s of strokes) this.apply(c, s);
    this.present();
  }
  /** The engine paints the strokes in the same way, on the full-size photo. */
  private apply(c: CanvasRenderingContext2D, s: BrushStroke): void {
    const { width, height } = this.finished, erase = s.erase, on = erase ? c : this.layer.getContext('2d')!;
    on.globalCompositeOperation = erase ? 'destination-out' : 'copy';
    on.lineCap = on.lineJoin = 'round'; on.lineWidth = s.size * width; on.strokeStyle = '#000';
    on.beginPath();
    for (const [x, y] of s.points) on.lineTo(x * width, y * height);
    const [x, y] = s.points.at(-1)!;
    on.lineTo(x * width + 0.01, y * height);
    on.stroke();
    if (erase) return;
    on.globalCompositeOperation = 'source-in';
    on.drawImage(this.photo!, 0, 0, width, height);
    c.globalCompositeOperation = 'source-over';
    c.drawImage(this.layer, 0, 0);
  }
  private present(): void {
    const el = this.canvas()?.nativeElement;
    if (!el || !this.cut) return;
    if (el.width !== this.finished.width || el.height !== this.finished.height) { el.width = this.finished.width; el.height = this.finished.height; }
    const c = el.getContext('2d')!;
    c.globalCompositeOperation = 'copy';
    c.drawImage(this.finished, 0, 0);
    if (this.stroke) this.apply(c, this.stroke);
  }

  // Brush
  choose(b: Brush): void { this.compare.set(false); this.brush.set(this.brush() === b ? undefined : b); this.pointer.set(undefined); }
  private place(e: MouseEvent): Point { const r = this.canvas()!.nativeElement.getBoundingClientRect(); return [(e.clientX - r.left) / r.width, (e.clientY - r.top) / r.height]; }
  down(e: PointerEvent): void {
    const tool = this.brush(), size = this.size();
    if (!tool || !size || e.button !== 0 || this.compare()) return;
    e.preventDefault();
    (e.currentTarget as Element).setPointerCapture(e.pointerId);
    this.stroke = { erase: tool === 'erase', size: this.thickness() / (size.width * this.scale()), points: [this.place(e)] };
    this.present();
  }
  move(e: PointerEvent): void {
    if (this.brush()) { const r = (e.currentTarget as Element).getBoundingClientRect(); this.pointer.set([e.clientX - r.left, e.clientY - r.top]); }
    if (!this.stroke) return;
    const events = e.getCoalescedEvents();
    for (const p of events.length ? events : [e]) this.stroke.points.push(this.place(p));
    this.present();
  }
  up(e: PointerEvent): void {
    const s = this.stroke;
    this.stroke = undefined;
    if (s && e.type !== 'pointercancel') this.s.paint(s); else if (s) this.present();
  }

  // View
  @HostListener('window:resize') fit(): void {
    const el = this.area()?.nativeElement, s = this.size();
    if (el && s) this.fitted.set(Math.min(2, (el.clientWidth - MARGIN) / s.width, (el.clientHeight - MARGIN) / s.height));
  }
  zoomTo(z: number): void { this.zoom.set(Math.min(8, Math.max(1, z))); }
  wheel(e: WheelEvent): void { if (e.ctrlKey) { e.preventDefault(); this.zoomTo(this.zoom() * (e.deltaY < 0 ? 1.2 : 1 / 1.2)); } }
  @HostListener('document:keydown', ['$event']) key(e: KeyboardEvent): void {
    if (!this.s.current() || document.querySelector('dialog[open]') || (e.target as HTMLElement).matches('input, textarea, select')) return;
    const k = e.key.toLowerCase(), run = (f: () => void) => { e.preventDefault(); f(); };
    if (e.ctrlKey) {
      if (k === 'z' && !e.shiftKey) run(() => this.s.undo()); else if (k === 'y' || k === 'z') run(() => this.s.redo()); else if (k === 's') run(() => void this.saveOne());
      else if (k === '+' || k === '=') run(() => this.zoomTo(this.zoom() * 1.5)); else if (k === '-') run(() => this.zoomTo(this.zoom() / 1.5)); else if (k === '0') run(() => this.zoomTo(1));
    } else if (!e.altKey && this.size()) {
      if (k === 'e') run(() => this.choose('erase')); else if (k === 'r') run(() => this.choose('restore')); else if (k === 'escape') run(() => this.brush.set(undefined));
      else if (k === '[' || k === ']') run(() => this.thickness.update((t) => Math.min(150, Math.max(6, t + (k === ']' ? 6 : -6)))));
    }
  }

  // Result
  set(change: Partial<RemoveBackgroundOptions>): void { this.s.look.update((l) => ({ ...l, ...change })); }
  async choosePicture(): Promise<void> { const [f] = await api.pickFiles(['image'], false); if (!f) return; if (f.error) this.toasts.show('bad', `“${f.name}”: ${f.error.message}`); else this.set({ imagePath: f.path }); }
  /** A picture as the background still has to be chosen. */
  readonly incomplete = computed(() => this.s.look().background === 'image' && !this.s.look().imagePath);
  async saveOne(): Promise<void> {
    const p = this.s.current();
    if (!p || !this.size() || this.saving() || this.incomplete()) return;
    const target = await api.pickSavePath(`${stem(p.file.path)} - no background.${this.s.format()}`, p.file.path);
    if (target) await this.run([p], target);
  }
  saveAll(): void { if (!this.saving() && !this.incomplete()) void this.run(this.s.photos()); }
  private async run(photos: Photo[], target?: string): Promise<void> {
    this.saving.set(true);
    const jobs = await this.s.save(photos, target).finally(() => this.saving.set(false)), done = jobs.filter((j) => j.status === 'done'), bad = jobs.find((j) => j.status === 'failed');
    if (bad) this.toasts.show('bad', [jobs.length > 1 ? `${plural(jobs.length - done.length, 'photo')} could not be saved. “${bad.title}”:` : '', bad.error!.message, bad.error!.hint].filter(Boolean).join(' '));
    if (!done.length) return;
    const one = done.length === 1, { path } = done[0].result!.outputs[0], open = one ? path : done[0].result!.folder;
    this.toasts.show('ok', one ? `Saved “${nameOf(path)}”.` : `${plural(done.length, 'photo')} saved.`, { label: one ? 'Open' : 'Open folder', run: () => void api.openPath(open).then((m) => m && this.toasts.show('bad', m)) });
  }
}
