import { Component, computed, input, output, signal, viewChild } from '@angular/core';
import type { PdfInfo } from '../../../shared/contracts';
import { formatPageRange, parsePageRange } from '../../../shared/page-range';
import { mobile } from '../state/api';
import { pageUrl } from '../state/format';
import { Dialog, Icon } from './controls';

/** Click to pick pages, Shift+click for a range. */
@Component({
  selector: 'app-page-picker', imports: [Dialog, Icon],
  template: `<app-dialog [heading]="heading()" [width]="860">
    <div class="bar"><button class="btn subtle" (click)="all()">Select all</button><button class="btn subtle" (click)="picked.set(none)">Clear</button>@if (!mobile) { <span class="muted small">Shift+click selects a range</span> }</div>
    <div class="grid">@if (pdf(); as p) { @for (s of p.pages; track $index) {
      <button class="thumb" [class.on]="picked().has($index + 1)" [attr.aria-pressed]="picked().has($index + 1)" [attr.aria-label]="'Page ' + ($index + 1)" (click)="toggle($index + 1, $event.shiftKey)">
        <span class="sheet" [style.aspect-ratio]="s.width + '/' + s.height"><img loading="lazy" [src]="url(p.docId, $index)" alt="" /></span><small>{{ $index + 1 }}</small>
        @if (picked().has($index + 1)) { <i><app-icon name="check" [size]="12" /></i> }
      </button> } }</div>
    <footer><span class="muted ellipsis">{{ picked().size ? text() : 'No pages selected' }}</span><button class="btn" (click)="dialog().close()">Cancel</button><button class="btn primary" [disabled]="!picked().size" (click)="done()">{{ action() }}</button></footer></app-dialog>`,
  styles: `
    .bar { display: flex; align-items: center; gap: 8px; padding: 0 16px 8px; }
    .grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(112px, 1fr)); gap: 10px; padding: 14px 18px; height: 52vh; overflow-y: auto; align-content: start; background: var(--sunken); border-block: 1px solid var(--line); }
    .thumb { position: relative; display: grid; gap: 6px; justify-items: center; padding: 8px; border: 2px solid transparent; border-radius: var(--r); background: none; content-visibility: auto; contain-intrinsic-size: 112px 170px; } .thumb:hover { background: var(--hover); } .thumb.on { border-color: var(--accent); background: var(--accent-soft); }
    .sheet { display: block; width: 100%; max-height: 150px; background: #fff; box-shadow: var(--shadow-1); } img { width: 100%; height: 100%; object-fit: contain; display: block; }
    i { position: absolute; top: 4px; right: 4px; display: grid; place-items: center; width: 20px; height: 20px; border-radius: 50%; background: var(--accent); color: var(--on-accent); }
    footer { display: flex; align-items: center; gap: 8px; padding: 14px 18px; span { flex: 1; } }
    @media (max-width: 840px), (max-height: 480px) { .grid { grid-template-columns: repeat(auto-fill, minmax(92px, 1fr)); padding: 10px; } footer { flex-wrap: wrap; padding: 12px; span { flex: 1 0 100%; } .btn { flex: 1; } } }`,
})
export class PagePicker {
  readonly mobile = mobile;
  readonly pdf = input<PdfInfo>();
  readonly heading = input('Choose pages');
  readonly action = input('Use these pages');
  readonly chosen = output<number[]>();
  readonly dialog = viewChild.required(Dialog);
  readonly none: ReadonlySet<number> = new Set();
  readonly picked = signal<ReadonlySet<number>>(this.none);
  readonly text = computed(() => `Pages ${formatPageRange([...this.picked()].sort((a, b) => a - b))}`);
  private anchor = 1;
  readonly url = (id: string, i: number) => pageUrl(id, i, 120);
  open(range = ''): void {
    let start: number[] = [];
    try { start = range.trim() ? parsePageRange(range, this.pdf()?.pages.length ?? 0) : []; } catch { /* invalid text: start empty */ }
    this.picked.set(new Set(start)); this.anchor = 1;
    this.dialog().show();
  }
  all(): void { this.picked.set(new Set(this.pdf()?.pages.map((_, i) => i + 1))); }
  toggle(n: number, range: boolean): void {
    this.picked.update((s) => {
      const next = new Set(s);
      if (range) for (let i = Math.min(n, this.anchor); i <= Math.max(n, this.anchor); i++) next.add(i);
      else if (!next.delete(n)) next.add(n);
      return next;
    });
    this.anchor = n;
  }
  done(): void { this.dialog().close(); this.chosen.emit([...this.picked()].sort((a, b) => a - b)); }
}
