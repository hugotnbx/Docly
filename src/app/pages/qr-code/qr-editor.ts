import { Component, HostListener, OnDestroy, computed, effect, inject, input, signal, viewChild } from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import type { FileInfo, QrCode, QrContent, QrDesign, QrKind } from '../../../../shared/contracts';
import { colorProblem, emptyContent, fullUrl, qrMatrix, qrProblem, qrText } from '../../../../shared/qr';
import { api } from '../../state/api';
import { Toasts, Unsaved } from '../../state/stores';
import { Dialog, DropTarget, Icon, Switch } from '../../ui/controls';
import { QrExport, QrPicture } from './qr-picture';
import { KINDS, QrCodes, titleOf } from './qr-state';

interface Field { key: string; label: string; example?: string; type?: string; long?: boolean }
const FIELDS: Record<QrKind, Field[]> = {
  link: [{ key: 'url', label: 'Link', example: 'https://example.com', type: 'url' }],
  text: [{ key: 'text', label: 'Text', example: 'What people will read when they scan the code', long: true }],
  wifi: [{ key: 'network', label: 'Network name', example: 'The name that phones show' }],
  contact: [{ key: 'firstName', label: 'First name' }, { key: 'lastName', label: 'Last name' }, { key: 'company', label: 'Company' }, { key: 'phone', label: 'Phone', type: 'tel' }, { key: 'email', label: 'E-mail', type: 'email' }, { key: 'website', label: 'Website', type: 'url' }],
  email: [{ key: 'to', label: 'To', example: 'name@example.com', type: 'email' }, { key: 'subject', label: 'Subject (optional)' }, { key: 'message', label: 'Message (optional)', long: true }],
  phone: [{ key: 'number', label: 'Phone number', example: '+32 2 123 45 67', type: 'tel' }],
};
/** From here on, the modules get small and a phone has to come close. */
const DENSE = 85;

@Component({
  selector: 'app-qr-editor', imports: [RouterLink, Icon, Dialog, DropTarget, Switch, QrPicture, QrExport],
  templateUrl: './qr-editor.html', styleUrls: ['../page.scss', './qr-editor.scss'],
})
export class QrEditorPage implements OnDestroy {
  /** From the address: the code to edit, or nothing for a new one. */
  readonly id = input<string>();
  private readonly codes = inject(QrCodes);
  private readonly router = inject(Router);
  private readonly toasts = inject(Toasts);
  private readonly unsaved = inject(Unsaved);
  private readonly leaveDialog = viewChild.required<Dialog>('leaving');
  readonly kinds = KINDS; readonly fullUrl = fullUrl;
  readonly original = signal<QrCode | undefined>(undefined);
  readonly name = signal('');
  readonly content = signal<QrContent>(emptyContent('link')!);
  readonly design = signal<QrDesign>({ dark: '#000000', light: '#ffffff' });
  readonly fields = computed(() => FIELDS[this.content().kind]);
  readonly wifi = computed(() => { const c = this.content(); return c.kind === 'wifi' ? c : undefined; });
  readonly busy = signal(false);
  private readonly matrix = computed(() => qrMatrix(qrText(this.content()), !!this.design().logo));
  /** Why there is no code to show yet. */
  readonly problem = computed(() => qrProblem(this.content()) ?? (this.matrix() ? undefined : `This is too much text for a QR code.${this.design().logo ? ' Use less text, or remove the logo.' : ' Use less text.'}`));
  readonly warnings = computed(() => [colorProblem(this.design().dark, this.design().light), !this.problem() && this.matrix()!.size >= DENSE ? 'This code is very detailed because of its long content. Print it large, or use less text.' : undefined].filter((w): w is string => !!w));
  private readonly state = computed(() => JSON.stringify([this.name(), this.content(), this.design()]));
  private readonly saved = signal(this.state());
  readonly dirty = computed(() => this.state() !== this.saved());
  /** What was typed for the other kinds, in case the user comes back to them. */
  private readonly others = new Map<QrKind, QrContent>();
  private answer?: (leave: boolean) => void;

  constructor() {
    effect(() => this.unsaved.set('qr-code', this.dirty() ? this.name().trim() || 'QR code' : ''));
    void this.codes.loaded.then(() => {
      const q = this.codes.find(this.id() ?? '');
      if (this.id() && !q) return void this.router.navigateByUrl('/qr-code', { replaceUrl: true });
      if (q) { this.original.set(q); this.name.set(q.name); this.content.set(q.content); this.design.set(q.design); this.saved.set(this.state()); }
    });
  }
  ngOnDestroy(): void { this.unsaved.set('qr-code', ''); }

  value = (key: string): string => (this.content() as unknown as Record<string, string>)[key];
  write(key: string, value: string): void { this.patch({ [key]: value }); }
  patch(change: Record<string, unknown>): void { this.content.update((c) => ({ ...c, ...change }) as QrContent); }
  choose(kind: QrKind): void { const c = this.content(); if (c.kind === kind) return; this.others.set(c.kind, c); this.content.set(this.others.get(kind) ?? emptyContent(kind)!); }
  paint(change: Partial<QrDesign>): void { this.design.update((d) => ({ ...d, ...change })); }

  async browse(): Promise<void> { const files = await api.pickFiles(['image'], false); if (files.length) await this.setLogo(files); }
  async setLogo([file]: FileInfo[]): Promise<void> {
    if (file.error) return this.toasts.show('bad', `“${file.name}”: ${file.error.message}`);
    this.busy.set(true);
    const r = await api.makeLogo(file.path);
    this.busy.set(false);
    if (r.ok) this.paint({ logo: r.value }); else this.toasts.show('bad', `“${file.name}”: ${r.error.message}`);
  }
  removeLogo(): void { this.design.update(({ dark, light }) => ({ dark, light })); }

  current = () => ({ name: this.name(), content: this.content(), design: this.design() });
  async save(): Promise<void> {
    if (this.problem() || this.busy()) return;
    const now = Date.now(), old = this.original(), q: QrCode = { ...this.current(), name: this.name().trim(), id: old?.id ?? crypto.randomUUID(), createdAt: old?.createdAt ?? now, changedAt: now };
    this.busy.set(true);
    const done = await this.codes.put(q);
    this.busy.set(false);
    if (!done) return;
    this.saved.set(this.state());
    this.toasts.show('ok', `“${titleOf(q)}” is saved.`);
    void this.router.navigateByUrl('/qr-code', { replaceUrl: true });
  }
  @HostListener('document:keydown.control.s', ['$event']) shortcut(e: Event): void { e.preventDefault(); if (!document.querySelector('dialog[open]')) void this.save(); }

  /** Asked by the router before another page opens. */
  leave(): boolean | Promise<boolean> {
    if (!this.dirty()) return true;
    this.leaveDialog().show();
    return new Promise((resolve) => (this.answer = resolve));
  }
  /** Closing the question in any other way means staying. */
  reply(leave: boolean): void { const a = this.answer; this.answer = undefined; a?.(leave); this.leaveDialog().close(); }
}
