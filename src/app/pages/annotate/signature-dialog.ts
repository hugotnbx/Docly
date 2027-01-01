import { Component, computed, output, signal, viewChild } from '@angular/core';
import type { FileInfo, Reply, Signature, SignatureArt } from '../../../../shared/contracts';
import { SIGNATURE_FONTS } from '../../../../shared/annotation-shapes';
import { api, compact } from '../../state/api';
import { Dialog, DropTarget, Icon, Segmented, Switch, type Choice } from '../../ui/controls';
import { loadHandwriting } from './fonts';
import { Pen, inkOf, outline, type Dab } from './signature-ink';

type Way = 'draw' | 'type' | 'image';

/** Makes a signature: drawn with the mouse, finger or stylus, typed, or taken from a photo. */
@Component({
  selector: 'app-signature-dialog', imports: [Dialog, DropTarget, Icon, Segmented, Switch],
  template: `<app-dialog #d heading="New signature" [width]="600"><div class="body">
    <app-segmented label="How to sign" [choices]="ways" [value]="way()" (valueChange)="choose($event)" />
    @switch (way()) {
      @case ('draw') {
        <div class="pad">
          <svg [attr.viewBox]="'0 0 ' + W + ' ' + H" aria-label="Signature pad" role="img" (pointerdown)="down($event)" (pointermove)="move($event)" (pointerup)="up()" (pointercancel)="up()" (mousedown)="$event.preventDefault()" (touchstart)="$event.preventDefault()">
            <line x1="40" [attr.x2]="W - 40" [attr.y1]="H - 56" [attr.y2]="H - 56" />
            @for (s of shapes(); track $index) { <path [attr.d]="s" [attr.fill]="color()" /> }
          </svg>
          @if (!strokes().length) { <span class="muted">Sign here</span> } @else { <button class="btn subtle clear" (click)="strokes.set([])"><app-icon name="undo" [size]="16" />Clear</button> }
        </div> }
      @case ('type') {
        <input #name class="input" aria-label="Your name" placeholder="Your name" maxlength="80" autocomplete="off" [value]="typed()" (input)="typed.set(name.value); error.set('')" />
        <div class="styles" role="radiogroup" aria-label="Style">@for (f of fonts; track f.id) { <button type="button" role="radio" [attr.aria-label]="f.name" [attr.aria-checked]="f.id === font()" [class.on]="f.id === font()" [style.font-family]="'Docly signature ' + f.id" [style.color]="color()" (click)="font.set(f.id); error.set('')">{{ typed().trim() || 'Your name' }}</button> }</div> }
      @case ('image') {
        <button class="photo" [appDrop]="['image']" (dropped)="read($event)" (click)="browse()">
          @if (busy()) { <span class="spinner"></span> } @else if (photo(); as p) { <img [src]="p.image" alt="Your signature" /> } @else { <app-icon name="imageAdd" [size]="28" /><b>Choose a photo of your signature</b><span class="muted small">Sign on plain white paper with a dark pen. Docly removes the background.</span> }
        </button> }
    }
    @if (error()) { <p class="small t-bad" role="alert">{{ error() }}</p> }
    @if (way() !== 'image') { <div class="colors" role="group" aria-label="Ink colour">@for (c of colors; track c.value) { <button type="button" class="ink" [attr.aria-label]="c.name + ' ink'" [attr.aria-pressed]="c.value === color()" [class.on]="c.value === color()" [style.background]="c.value" (click)="color.set(c.value)"></button> }<span class="muted small">Ink colour</span></div> }
    <app-switch label="Remember this signature" [hint]="lasting() ? 'Kept on this device only. You can delete it from the signature menu.' : 'Only until you close Docly: this system has no keyring to store it safely.'" [(value)]="keep" />
    <p class="muted small">This puts a picture of your signature on the page. It is not a certificate-based digital signature.</p>
    <div class="actions"><button class="btn" (click)="d.close()">Cancel</button><button class="btn primary" [disabled]="!ready() || busy()" (click)="finish()">Use signature</button></div>
  </div></app-dialog>`,
  styles: `.body { display: grid; grid-auto-rows: max-content; gap: 14px; padding: 6px 22px 22px; overflow-y: auto; } .actions { display: flex; justify-content: flex-end; gap: 8px; }
    .pad { position: relative; border: 1px solid var(--line-strong); border-radius: var(--r-l); background: #fff; overflow: hidden; svg { display: block; width: 100%; touch-action: none; cursor: crosshair; } line { stroke: #c9c9d6; stroke-width: 1.5; } > span { position: absolute; left: 0; right: 0; bottom: 12%; text-align: center; color: #8a8a99; pointer-events: none; } }
    .clear { position: absolute; right: 6px; top: 6px; height: 30px; color: #44445a; }
    .styles { display: grid; grid-template-columns: 1fr 1fr; gap: 8px; button { height: 76px; min-width: 0; padding: 0 14px; overflow: hidden; white-space: nowrap; font-size: 34px; line-height: 70px; border: 1px solid var(--line-strong); border-radius: var(--r); background: #fff; &.on { border-color: var(--accent); box-shadow: 0 0 0 1px var(--accent); } } }
    .photo { display: grid; place-content: center; justify-items: center; gap: 6px; height: 200px; padding: 14px; border: 1.5px dashed var(--line-strong); border-radius: var(--r-l); background: var(--accent-softer); img { max-width: 100%; max-height: 170px; background: #fff; border-radius: var(--r-s); } &:hover, &.drop-over { border-color: var(--accent); } }
    @media (max-width: 840px), (max-height: 480px) { .pad > span { bottom: 4% !important; } .body { padding: 6px 14px 14px; } .styles { grid-template-columns: 1fr; button { height: 60px; line-height: 56px; } } .actions .btn { flex: 1; } }
    .colors { display: flex; align-items: center; gap: 10px; } .ink { width: 24px; height: 24px; padding: 0; border: 1px solid var(--line-strong); border-radius: 50%; &.on { box-shadow: 0 0 0 2px var(--card), 0 0 0 4px var(--accent); } }`,
})
export class SignatureDialog {
  readonly done = output<{ signature: Signature; keep: boolean }>();
  private readonly dialog = viewChild.required(Dialog);
  readonly W = 556; readonly H = compact() && innerHeight > innerWidth ? 330 : 210;
  readonly ways: Choice<Way>[] = [{ value: 'draw', label: 'Draw', icon: 'pen' }, { value: 'type', label: 'Type', icon: 'text' }, { value: 'image', label: 'Photo', icon: 'image' }];
  readonly fonts = Object.entries(SIGNATURE_FONTS).map(([id, f]) => ({ id, name: f.name }));
  readonly colors = [{ value: '#1b1b26', name: 'Black' }, { value: '#1a3a9c', name: 'Blue' }];
  readonly way = signal<Way>('draw');
  readonly color = signal('#1b1b26');
  readonly strokes = signal<Dab[][]>([]);
  readonly shapes = computed(() => this.strokes().map((s) => outline(s)));
  readonly typed = signal('');
  readonly font = signal(this.fonts[0].id);
  readonly photo = signal<Extract<SignatureArt, { kind: 'picture' }> | undefined>(undefined);
  readonly keep = signal(true);
  readonly lasting = signal(true);
  readonly busy = signal(false);
  readonly error = signal('');
  readonly ready = computed(() => (this.way() === 'draw' ? !!inkOf(this.strokes()) : this.way() === 'type' ? !!this.typed().trim() : !!this.photo()));
  private pen?: Pen;

  show(): void { this.strokes.set([]); this.photo.set(undefined); this.error.set(''); void loadHandwriting(); void api.keepsSignatures().then((v) => this.lasting.set(v)); this.dialog().show(); }
  choose(way: Way): void { this.way.set(way); this.error.set(''); }

  /*
   * The pad also refuses touchstart. Otherwise the browser takes a quick stroke for a flick that scrolls,
   * and uses the next tap, often on "Use signature", to stop that scrolling instead of pressing the button.
   */
  down(e: PointerEvent): void { if (e.button !== 0) return; (e.currentTarget as Element).setPointerCapture(e.pointerId); this.pen = new Pen(); this.strokes.update((s) => [...s, []]); this.move(e); }
  move(e: PointerEvent): void {
    if (!this.pen) return;
    const box = (e.currentTarget as Element).getBoundingClientRect(), k = this.W / box.width, events = e.getCoalescedEvents?.() ?? [];
    for (const p of events.length ? events : [e]) this.pen.add((p.clientX - box.left) * k, (p.clientY - box.top) * k, p.timeStamp, p.pointerType === 'pen' ? p.pressure : undefined);
    const dabs = [...this.pen.dabs];
    this.strokes.update((s) => [...s.slice(0, -1), dabs]);
  }
  up(): void { this.pen = undefined; }

  async browse(): Promise<void> { const files = await api.pickFiles(['image'], false); if (files.length) await this.read(files); }
  async read([file]: FileInfo[]): Promise<void> {
    if (file.error) { this.error.set(file.error.message); return; }
    const art = await this.make(() => api.makeSignature({ path: file.path }));
    if (art?.kind === 'picture') this.photo.set(art);
  }
  private async make(work: () => Promise<Reply<SignatureArt>>): Promise<SignatureArt | undefined> {
    this.busy.set(true); this.error.set('');
    const r = await work();
    this.busy.set(false);
    if (r.ok) return r.value;
    this.error.set([r.error.message, r.error.hint].filter(Boolean).join(' '));
    return undefined;
  }
  async finish(): Promise<void> {
    const art = this.way() === 'draw' ? inkOf(this.strokes()) : this.way() === 'image' ? this.photo() : await this.make(() => api.makeSignature({ text: this.typed(), font: this.font() }));
    if (!art) return;
    this.dialog().close();
    this.done.emit({ signature: { ...art, id: crypto.randomUUID(), color: this.color() }, keep: this.keep() });
  }
}
