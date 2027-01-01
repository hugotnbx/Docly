import { ChangeDetectionStrategy, Component, Directive, ElementRef, HostListener, computed, inject, input, model, output, signal, viewChild } from '@angular/core';
import type { FileInfo, FileKind } from '../../../shared/contracts';
import { api } from '../state/api';
import { Toasts } from '../state/stores';
import { ICONS, type IconName } from './icons';

@Component({
  selector: 'app-icon', changeDetection: ChangeDetectionStrategy.OnPush,
  template: `<svg [attr.width]="size()" [attr.height]="size()" viewBox="0 0 20 20" fill="currentColor" aria-hidden="true"><path [attr.d]="path()" /></svg>`,
  styles: `:host { display: inline-flex; flex: none; }`,
})
export class Icon {
  readonly name = input.required<IconName>();
  readonly size = input(20);
  readonly path = computed(() => ICONS[this.name()]);
}

export interface Choice<T> { value: T; label: string; icon?: IconName }
@Component({
  selector: 'app-segmented', imports: [Icon], changeDetection: ChangeDetectionStrategy.OnPush,
  template: `<div role="radiogroup" [attr.aria-label]="label()">
    @for (c of choices(); track c.value) {
      <button type="button" role="radio" [attr.aria-checked]="c.value === value()" [class.on]="c.value === value()" (click)="value.set(c.value)">
        @if (c.icon) { <app-icon [name]="c.icon" [size]="16" /> } {{ c.label }}
      </button>
    }</div>`,
  styles: `
    div { display: flex; gap: 2px; padding: 3px; border-radius: 9px; background: var(--sunken); border: 1px solid var(--line); }
    button { flex: 1; min-width: 0; display: flex; align-items: center; justify-content: center; gap: 6px; height: 28px; padding: 0 8px; border: 1px solid transparent; border-radius: 6px; background: transparent; color: var(--text-2); font-size: 13px; white-space: nowrap; transition: background .12s, color .12s; }
    button:hover { color: var(--text); background: var(--hover); }
    button.on { background: var(--card); color: var(--accent-text); font-weight: 600; border-color: var(--line); box-shadow: var(--shadow-1); }`,
})
export class Segmented<T> {
  readonly choices = input.required<Choice<T>[]>();
  readonly value = model.required<T>();
  readonly label = input('');
}

@Component({
  selector: 'app-switch', changeDetection: ChangeDetectionStrategy.OnPush,
  template: `<button type="button" role="switch" [attr.aria-checked]="value()" (click)="value.set(!value())"><span class="t"><span>{{ label() }}</span>@if (hint()) { <small>{{ hint() }}</small> }</span><i></i></button>`,
  styles: `
    button { width: 100%; display: flex; align-items: center; justify-content: space-between; gap: 16px; padding: 2px 0; border: 0; background: none; text-align: left; }
    .t { display: grid; } small { font-size: 12px; line-height: 16px; color: var(--text-2); }
    i { flex: none; position: relative; width: 40px; height: 20px; border-radius: 10px; border: 1px solid var(--text-3); transition: background .15s, border-color .15s; }
    i::after { content: ''; position: absolute; top: 3px; left: 3px; width: 12px; height: 12px; border-radius: 50%; background: var(--text-2); transition: transform .18s var(--ease), background .15s; }
    button:hover i::after { scale: 1.12; }
    [aria-checked='true'] i { background: var(--accent); border-color: var(--accent); } [aria-checked='true'] i::after { transform: translateX(20px); background: var(--on-accent); }`,
})
export class Switch {
  readonly value = model.required<boolean>();
  readonly label = input.required<string>();
  readonly hint = input('');
}

@Component({
  selector: 'app-slider', changeDetection: ChangeDetectionStrategy.OnPush,
  template: `<div class="top"><span>{{ label() }}</span><output>{{ value() }}{{ unit() }}</output></div>
    <input type="range" [attr.aria-label]="label()" [min]="min()" [max]="max()" [step]="step()" [value]="value()" [style.--fill.%]="((value() - min()) / (max() - min())) * 100" (input)="value.set(+$any($event.target).value)" />`,
  styles: `.top { display: flex; justify-content: space-between; font-size: 13px; font-weight: 600; margin-bottom: 4px; } output { color: var(--text-2); font-weight: 400; font-variant-numeric: tabular-nums; }`,
})
export class Slider {
  readonly value = model.required<number>();
  readonly label = input.required<string>();
  readonly unit = input('');
  readonly min = input(0);
  readonly max = input(100);
  readonly step = input(1);
}

/** Native modal dialog: traps focus and closes on Esc. */
@Component({
  selector: 'app-dialog', imports: [Icon],
  template: `<dialog #d (close)="ended()" (mousedown)="outside($event)" [style.width.px]="width()">
    @if (open()) { <header><h2>{{ heading() }}</h2><button class="btn subtle icon" aria-label="Close" (click)="d.close()"><app-icon name="close" /></button></header><ng-content /> }</dialog>`,
  styles: `dialog[open] { display: flex; flex-direction: column; } header { display: flex; align-items: center; justify-content: space-between; padding: 14px 14px 6px 22px; }`,
})
export class Dialog {
  readonly heading = input('');
  readonly width = input(440);
  readonly closed = output<void>();
  readonly open = signal(false);
  private readonly el = viewChild.required<ElementRef<HTMLDialogElement>>('d');
  show(): void { this.open.set(true); this.el().nativeElement.showModal(); }
  close(): void { this.el().nativeElement.close(); this.open.set(false); }
  /** Also after Esc, the cross or a click outside. The event comes a moment late, when the dialog may be open again. */
  ended(): void { if (!this.el().nativeElement.open) this.open.set(false); this.closed.emit(); }
  /** Returns nothing on purpose: Angular cancels an event whose handler returns false, and fields could then not be clicked into. */
  outside(e: Event): void { if (e.target === e.currentTarget) this.el().nativeElement.close(); }
}

/** Accepts files dropped from the file manager, with a clear highlight while they hover. */
@Directive({ selector: '[appDrop]', host: { '[class.drop-over]': 'over()', '[class.drop-bad]': 'over() && bad()' } })
export class DropTarget {
  readonly accepts = input<FileKind[]>([], { alias: 'appDrop' });
  readonly dropped = output<FileInfo[]>();
  readonly over = signal(false);
  readonly bad = signal(false);
  private depth = 0;
  private readonly toasts = inject(Toasts);
  private isFile(e: DragEvent): boolean { return !!e.dataTransfer?.types.includes('Files'); }
  @HostListener('dragenter', ['$event']) enter(e: DragEvent): void {
    if (!this.isFile(e)) return;
    e.preventDefault(); this.depth++;
    // Before the drop, browsers only reveal the MIME type, and only for types the system knows.
    const types = [...(e.dataTransfer?.items ?? [])].map((i) => i.type).filter(Boolean);
    const fits = (t: string) => this.accepts().some((k) => (k === 'pdf' ? t === 'application/pdf' : k === 'image' ? t.startsWith('image/') : !t.startsWith('image/') && t !== 'application/pdf'));
    this.bad.set(types.length > 0 && this.accepts().length > 0 && !types.some(fits));
    this.over.set(true);
  }
  @HostListener('dragover', ['$event']) move(e: DragEvent): void { if (this.isFile(e)) { e.preventDefault(); e.stopPropagation(); e.dataTransfer!.dropEffect = 'copy'; } }
  @HostListener('dragleave', ['$event']) leave(e: DragEvent): void { if (this.isFile(e) && --this.depth <= 0) { this.depth = 0; this.over.set(false); } }
  @HostListener('drop', ['$event']) async drop(e: DragEvent): Promise<void> {
    if (!this.isFile(e)) return;
    e.preventDefault(); e.stopPropagation(); this.depth = 0; this.over.set(false);
    const files = await api.registerDropped([...(e.dataTransfer?.files ?? [])]);
    this.emit(files);
  }
  private emit(files: FileInfo[]): void {
    const { good, rejected } = sortFiles(files, this.accepts());
    if (rejected.length) this.toasts.show('bad', whySkipped(rejected));
    if (good.length) this.dropped.emit(good);
  }
}
export const whySkipped = (rejected: FileInfo[]) => (rejected.length === 1 ? `“${rejected[0].name}”: ${rejected[0].error?.message ?? 'this tool cannot use this type of file.'}` : `${rejected.length} files were skipped because this tool cannot use them.`);
export function sortFiles(files: FileInfo[], accepts: FileKind[]): { good: FileInfo[]; rejected: FileInfo[] } {
  const ok = (f: FileInfo) => !f.error && (accepts.length ? accepts.includes(f.kind) : f.kind !== 'unsupported');
  return { good: files.filter(ok), rejected: files.filter((f) => !ok(f)) };
}

@Component({
  selector: 'app-password', imports: [Icon],
  template: `<form (submit)="send($event)"><div><input #i class="input" [type]="shown() ? 'text' : 'password'" [placeholder]="placeholder()" [value]="value()" (input)="value.set(i.value)" (keydown.enter)="send($event)" autocomplete="off" [attr.aria-label]="placeholder()" />
    <button type="button" class="btn subtle icon s" [attr.aria-label]="shown() ? 'Hide password' : 'Show password'" (click)="shown.set(!shown())"><app-icon [name]="shown() ? 'eyeOff' : 'eye'" [size]="16" /></button></div>
    @if (action()) { <button class="btn" [disabled]="!value()">{{ action() }}</button> }</form>`,
  styles: `form { display: flex; gap: 8px; } div { position: relative; flex: 1; } .input { padding-right: 38px; } .icon { position: absolute; right: 3px; top: 3px; }`,
})
export class PasswordField {
  readonly value = model('');
  readonly placeholder = input('Password');
  readonly action = input('');
  readonly entered = output<string>();
  readonly shown = signal(false);
  /** Enter comes here directly: the browser ignores it while the button is still disabled, as when a password manager types very fast. */
  send(e: Event): void { e.preventDefault(); if (this.value()) this.entered.emit(this.value()); }
}
