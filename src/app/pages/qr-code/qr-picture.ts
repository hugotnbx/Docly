import { ChangeDetectionStrategy, Component, computed, inject, input, signal, viewChild } from '@angular/core';
import type { QrContent, QrDesign, QrFormat } from '../../../../shared/contracts';
import { QUIET, logoBox, qrMatrix, qrPath, qrText } from '../../../../shared/qr';
import { Dialog, Icon } from '../../ui/controls';
import type { IconName } from '../../ui/icons';
import { QrCodes } from './qr-state';

/** A QR code on screen, drawn from the same outline as the saved files. */
@Component({
  selector: 'app-qr-picture', changeDetection: ChangeDetectionStrategy.OnPush,
  template: `@if (matrix(); as m) { <svg role="img" aria-label="QR code" [attr.viewBox]="'0 0 ' + side(m) + ' ' + side(m)">
    <rect [attr.width]="side(m)" [attr.height]="side(m)" [attr.fill]="design().light" /><path shape-rendering="crispEdges" [attr.fill]="design().dark" [attr.d]="path(m)" />
    @if (design().logo; as logo) { <image [attr.x]="box(m).at" [attr.y]="box(m).at" [attr.width]="box(m).width" [attr.height]="box(m).width" [attr.href]="logo" /> }</svg> }`,
  styles: `:host { display: block; } svg { display: block; width: 100%; border-radius: inherit; }`,
})
export class QrPicture {
  readonly content = input.required<QrContent>();
  readonly design = input.required<QrDesign>();
  readonly matrix = computed(() => qrMatrix(qrText(this.content()), !!this.design().logo));
  readonly side = (m: { size: number }) => m.size + 2 * QUIET;
  readonly path = qrPath; readonly box = logoBox;
}

/** Asks for the kind of file. */
@Component({
  selector: 'app-qr-export', imports: [Dialog, Icon],
  template: `<app-dialog #d heading="Save QR code as" [width]="420"><div class="list">
    @for (f of formats; track f.id) { <button (click)="d.close(); save(f.id)"><span class="tile"><app-icon [name]="f.icon" /></span><span><b>{{ f.label }}</b><small>{{ f.text }}</small></span></button> }
  </div></app-dialog>`,
  styleUrl: '../page.scss',
  styles: `:host { display: contents; } .list { display: grid; gap: 8px; padding: 6px 22px 22px; } .list button { display: flex; align-items: center; gap: 14px; padding: 12px; border: 1px solid var(--line-strong); border-radius: var(--r-l); background: var(--card); text-align: left; &:hover { border-color: var(--accent); background: var(--accent-softer); } > span:last-child { display: grid; } } small { font-size: 12px; line-height: 16px; color: var(--text-2); }`,
})
export class QrExport {
  private readonly codes = inject(QrCodes);
  private readonly dialog = viewChild.required(Dialog);
  private readonly code = signal<Parameters<QrCodes['export']>[0] | undefined>(undefined);
  readonly formats: { id: QrFormat; label: string; text: string; icon: IconName }[] = [
    { id: 'png', label: 'PNG picture', text: 'For documents, messages and the web', icon: 'image' },
    { id: 'svg', label: 'SVG drawing', text: 'For design programs, sharp at any size', icon: 'pen' },
    { id: 'pdf', label: 'PDF', text: 'For printing, sharp at any size', icon: 'docPdf' },
  ];
  show(code: Parameters<QrCodes['export']>[0]): void { this.code.set(code); this.dialog().show(); }
  save(format: QrFormat): void { void this.codes.export(this.code()!, format); }
}
