import { Injectable, inject, signal } from '@angular/core';
import type { JobError, QrCode, QrContent, QrDesign, QrFormat, QrKind } from '../../../../shared/contracts';
import { qrSummary } from '../../../../shared/qr';
import { api } from '../../state/api';
import { nameOf } from '../../state/format';
import { JobsStore, Toasts } from '../../state/stores';
import type { IconName } from '../../ui/icons';

export const KINDS: { id: QrKind; label: string; icon: IconName }[] = [
  { id: 'link', label: 'Link', icon: 'link' }, { id: 'text', label: 'Text', icon: 'text' }, { id: 'wifi', label: 'Wi-Fi', icon: 'wifi' },
  { id: 'contact', label: 'Contact', icon: 'person' }, { id: 'email', label: 'E-mail', icon: 'mail' }, { id: 'phone', label: 'Phone', icon: 'call' },
];
export const kindOf = (c: QrContent) => KINDS.find((k) => k.id === c.kind)!;
export const titleOf = (q: { name: string; content: QrContent }) => q.name.trim() || qrSummary(q.content);

/** The QR codes of the user, kept on this device until the user deletes them. */
@Injectable({ providedIn: 'root' })
export class QrCodes {
  private readonly jobs = inject(JobsStore);
  private readonly toasts = inject(Toasts);
  readonly list = signal<QrCode[]>([]);
  readonly loaded = api.getQrCodes().then((l) => this.list.set(l));

  find(id: string): QrCode | undefined { return this.list().find((q) => q.id === id); }
  /** Adds a code, or replaces the one with the same id. */
  async put(code: QrCode): Promise<boolean> {
    const known = !!this.find(code.id);
    return this.write(known ? this.list().map((q) => (q.id === code.id ? code : q)) : [code, ...this.list()]);
  }
  async duplicate(q: QrCode): Promise<void> {
    const now = Date.now(), copy = { ...structuredClone(q), id: crypto.randomUUID(), name: `${titleOf(q)} (copy)`, createdAt: now, changedAt: now }, at = this.list().indexOf(q) + 1;
    await this.write([...this.list().slice(0, at), copy, ...this.list().slice(at)]);
  }
  remove(id: string): Promise<boolean> { return this.write(this.list().filter((q) => q.id !== id)); }
  private async write(next: QrCode[]): Promise<boolean> {
    const before = this.list();
    this.list.set(next);
    if (await api.setQrCodes(next).catch(() => false)) return true;
    this.list.set(before);
    this.toasts.show('bad', 'Your QR codes could not be saved on this device. There may not be enough free space.');
    return false;
  }

  /** Asks where to save the picture, and makes it. */
  async export(q: { name: string; content: QrContent; design: QrDesign }, format: QrFormat): Promise<void> {
    const name = titleOf(q).replace(/^https?:\/\//i, '').replace(/[<>:"/\\|?*\u0000-\u001f]+/g, '_').replace(/^[_. ]+|[_. ]+$/g, '').slice(0, 80) || 'QR code';
    const target = await api.pickSavePath(`${name}.${format}`);
    if (!target) return;
    const job = await this.jobs.run({ operation: 'qr-code', inputs: [], options: { content: q.content, design: q.design, format }, outputFile: target });
    if (job.status === 'done') { const file = job.result!.outputs[0].path; this.toasts.show('ok', `Saved “${nameOf(file)}”.`, { label: 'Open', run: () => void this.open(file) }); }
    else this.failed(job.error);
  }
  private async open(path: string): Promise<void> { const e = await api.openPath(path); if (e) this.toasts.show('bad', e); }
  private failed(e?: JobError): void { this.toasts.show('bad', [e?.message ?? 'Saving was cancelled.', e?.hint].filter(Boolean).join(' ')); }
}
