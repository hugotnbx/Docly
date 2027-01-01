import { Component, inject, signal, viewChild } from '@angular/core';
import { RouterLink } from '@angular/router';
import type { QrCode } from '../../../../shared/contracts';
import { qrSummary } from '../../../../shared/qr';
import { device } from '../../state/api';
import { ago } from '../../state/format';
import { Dialog, Icon } from '../../ui/controls';
import { QrExport, QrPicture } from './qr-picture';
import { QrCodes, kindOf, titleOf } from './qr-state';

@Component({
  selector: 'app-qr-list', imports: [RouterLink, Icon, Dialog, QrPicture, QrExport],
  template: `<div class="page"><header><div><h1>QR codes</h1><p class="lead">Made and kept on this {{ device }}. They work without Docly or any online service, and never expire.</p></div>
      @if (codes.list().length) { <a class="btn primary" routerLink="/qr-code/new"><app-icon name="add" />New QR code</a> }</header>
    @if (ready()) {
      @if (!codes.list().length) { <div class="none"><app-icon name="qrCode" [size]="44" /><h2>No QR codes yet</h2><p class="muted">Make one for a link, a text, a Wi-Fi network, a contact, an e-mail or a phone number.</p><a class="btn primary large" routerLink="/qr-code/new"><app-icon name="add" />New QR code</a></div> }
      <ul>@for (q of codes.list(); track q.id) { <li class="card">
        <a class="open" [routerLink]="'/qr-code/' + q.id" [attr.aria-label]="'Edit ' + title(q)"><app-qr-picture [content]="q.content" [design]="q.design" /></a>
        <div class="info"><h3 class="ellipsis" [title]="title(q)">{{ title(q) }}</h3><p class="small muted ellipsis" [title]="summary(q.content)"><app-icon [name]="kind(q.content).icon" [size]="16" />{{ summary(q.content) }}</p><p class="small muted">{{ q.changedAt > q.createdAt ? 'Changed' : 'Made' }} {{ ago(q.changedAt).toLowerCase() }}</p>
          <div class="actions"><button class="btn" (click)="export.show(q)"><app-icon name="save" [size]="16" />Save as…</button><span class="grow"></span>
            <a class="btn subtle icon s" [routerLink]="'/qr-code/' + q.id" title="Edit" [attr.aria-label]="'Edit ' + title(q)"><app-icon name="edit" [size]="16" /></a>
            <button class="btn subtle icon s" title="Duplicate" [attr.aria-label]="'Duplicate ' + title(q)" (click)="copy(q)"><app-icon name="copy" [size]="16" /></button>
            <button class="btn subtle icon s danger" title="Delete" [attr.aria-label]="'Delete ' + title(q)" (click)="doomed.set(q); confirm.show()"><app-icon name="delete" [size]="16" /></button></div></div>
      </li> }</ul>
    }</div>
    <app-qr-export #export />
    <app-dialog #confirm heading="Delete this QR code?"><div class="body"><p class="muted">“{{ doomed() ? title(doomed()!) : '' }}” will be removed from your list. Copies that you have printed or shared keep working: a QR code carries its content itself.</p><div class="buttons"><button class="btn" (click)="confirm.close()">Cancel</button><button class="btn primary" (click)="confirm.close(); remove()">Delete</button></div></div></app-dialog>`,
  styleUrl: '../page.scss',
  styles: `header { display: flex; align-items: center; gap: 16px; > div { flex: 1; } } ul { display: grid; grid-template-columns: repeat(auto-fill, minmax(min(100%, 380px), 1fr)); gap: 12px; margin: 24px 0 0; padding: 0; list-style: none; } li { display: flex; gap: 16px; padding: 14px; min-width: 0; }
    .open { flex: none; align-self: start; width: 120px; border-radius: var(--r); border: 1px solid var(--line-strong); overflow: hidden; &:hover { border-color: var(--accent); } } .info { flex: 1; min-width: 0; display: flex; flex-direction: column; gap: 3px; p { display: flex; align-items: center; gap: 6px; } } .info p.ellipsis { display: block; app-icon { vertical-align: -3px; margin-right: 6px; } } .actions { display: flex; align-items: center; gap: 2px; margin-top: auto; padding-top: 8px; } .grow { flex: 1; }
    .none { text-align: center; display: grid; justify-items: center; gap: 6px; padding: 90px 0; > app-icon { color: var(--accent-text); margin-bottom: 8px; } .btn { margin-top: 14px; } } .body { display: grid; gap: 16px; padding: 4px 22px 22px; } .buttons { display: flex; justify-content: flex-end; gap: 8px; }
    @media (max-width: 840px), (max-height: 480px) { header { flex-wrap: wrap; } .open { width: 96px; } li { gap: 12px; padding: 12px; } .actions .btn:first-child { padding: 0 10px; } .none { padding: 40px 0; } }`,
})
export class QrListPage {
  readonly codes = inject(QrCodes);
  readonly ready = signal(false);
  readonly doomed = signal<QrCode | undefined>(undefined);
  readonly export = viewChild.required(QrExport);
  readonly device = device; readonly ago = ago; readonly title = titleOf; readonly kind = kindOf; readonly summary = qrSummary;
  constructor() { void this.codes.loaded.finally(() => this.ready.set(true)); }
  copy(q: QrCode): void { void this.codes.duplicate(q); }
  remove(): void { void this.codes.remove(this.doomed()!.id); }
}
