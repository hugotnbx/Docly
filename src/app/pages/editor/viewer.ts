import { Component, ElementRef, computed, inject, signal, viewChild } from '@angular/core';
import { Icon } from '../../ui/controls';
import { pageUrl } from '../../state/format';
import { EditorState } from './editor-state';
import { compact } from '../../state/api';

/** Full-size page view with zoom and keyboard navigation. */
@Component({
  selector: 'app-viewer', imports: [Icon],
  template: `<dialog #d (keydown)="key($event)" (close)="open.set(false)">@if (open() && page(); as p) {
    <header><b>Page {{ index() + 1 }} of {{ s.pages().length }}</b><span class="grow"></span>
      <button class="btn subtle icon" aria-label="Zoom out" title="Zoom out (−)" [disabled]="zoom() <= 0.5" (click)="by(1 / 1.25)"><app-icon name="zoomOut" /></button><button class="btn subtle pct" title="Fit to window (0)" (click)="zoom.set(1)">{{ (zoom() * 100).toFixed(0) }}%</button><button class="btn subtle icon" aria-label="Zoom in" title="Zoom in (+)" [disabled]="zoom() >= 5" (click)="by(1.25)"><app-icon name="zoomIn" /></button>
      <button class="btn subtle icon" aria-label="Close" (click)="d.close()"><app-icon name="close" /></button></header>
    <div class="stage" (wheel)="wheel($event)"><div class="box" [style.width.px]="size().w" [style.height.px]="size().h"><div class="sheet" [style.width.px]="size().iw" [style.height.px]="size().ih" [style.transform]="'translate(-50%, -50%) rotate(' + p.rotate + 'deg)'">@if (!p.blank) { <img [src]="url()" alt="" /> }</div></div></div>
    <button class="nav l" aria-label="Previous page" [disabled]="index() === 0" (click)="go(-1)"><app-icon name="left" [size]="24" /></button><button class="nav r" aria-label="Next page" [disabled]="index() === s.pages().length - 1" (click)="go(1)"><app-icon name="right" [size]="24" /></button> }</dialog>`,
  styles: `
    dialog[open] { display: flex; flex-direction: column; } dialog { width: calc(100vw - 64px); height: calc(100vh - 80px); overflow: hidden; } header { display: flex; align-items: center; gap: 4px; padding: 10px 12px 10px 20px; border-bottom: 1px solid var(--line); } .grow { flex: 1; } .pct { width: 62px; padding: 0; }
    .stage { flex: 1; min-height: 0; overflow: auto; display: grid; place-items: safe center; padding: 20px 64px; background: var(--sunken); } .box { position: relative; } .sheet { position: absolute; top: 50%; left: 50%; background: #fff; box-shadow: var(--shadow-3); } img { width: 100%; height: 100%; display: block; }
    .nav { position: absolute; top: 50%; display: grid; place-items: center; width: 40px; height: 56px; border: 1px solid var(--line-strong); border-radius: var(--r); background: var(--card); box-shadow: var(--shadow-2); } .nav:hover:not(:disabled) { background: var(--card-hover); } .nav:disabled { opacity: .3; } .l { left: 14px; } .r { right: 28px; }
    @media (max-width: 840px), (max-height: 480px) { dialog { width: calc(100vw - 12px); } header { padding: 6px 6px 6px 14px; } .stage { padding: 12px; } .nav { top: auto; bottom: 14px; } .r { right: 14px; } }`,
})
export class Viewer {
  readonly s = inject(EditorState);
  readonly open = signal(false);
  readonly index = signal(0);
  readonly zoom = signal(1);
  private readonly el = viewChild.required<ElementRef<HTMLDialogElement>>('d');
  readonly page = computed(() => this.s.pages()[this.index()]);
  readonly size = computed(() => {
    const p = this.page(), turned = p.rotate % 180 !== 0;
    const [w, h] = turned ? [p.height, p.width] : [p.width, p.height];
    const k = Math.min((innerWidth - (compact() ? 36 : 192)) / w, (innerHeight - 183) / h) * this.zoom();
    return { w: w * k, h: h * k, iw: p.width * k, ih: p.height * k };
  });
  readonly url = computed(() => { const p = this.page(); return pageUrl(this.s.sources()[p.source].info.docId, p.index, Math.min(2000, Math.ceil(this.size().iw / 400) * 400)); });
  show(index: number): void { this.index.set(index); this.zoom.set(1); this.open.set(true); this.el().nativeElement.showModal(); }
  by(f: number): void { this.zoom.update((z) => Math.min(5, Math.max(0.5, z * f))); }
  go(d: number): void { this.index.update((i) => Math.min(this.s.pages().length - 1, Math.max(0, i + d))); }
  wheel(e: WheelEvent): void { if (e.ctrlKey) { e.preventDefault(); this.by(e.deltaY < 0 ? 1.15 : 1 / 1.15); } }
  key(e: KeyboardEvent): void {
    if (e.key === 'ArrowRight' || e.key === 'PageDown') this.go(1); else if (e.key === 'ArrowLeft' || e.key === 'PageUp') this.go(-1);
    else if (e.key === '+' || e.key === '=') this.by(1.25); else if (e.key === '-') this.by(1 / 1.25); else if (e.key === '0') this.zoom.set(1); else return;
    e.preventDefault();
  }
}
