import { Component, ElementRef, HostListener, computed, inject, signal, viewChild } from '@angular/core';
import { Router } from '@angular/router';
import type { FileInfo, JobError, PdfInfo } from '../../../../shared/contracts';
import { api, mobile } from '../../state/api';
import { bytes, nameOf, pageUrl, pathKey, plural, stem } from '../../state/format';
import { Handoff, Toasts } from '../../state/stores';
import { Dialog, DropTarget, Icon, PasswordField } from '../../ui/controls';
import { PagePicker } from '../../ui/page-picker';
import { EditorState, type EditorPage as Sheet } from './editor-state';
import { Viewer } from './viewer';

type Pending = { path: string; purpose: 'open' | 'insert' | 'replace' };

@Component({ selector: 'app-editor', imports: [Icon, DropTarget, Dialog, PasswordField, PagePicker, Viewer], templateUrl: './editor.html', styleUrl: './editor.scss' })
export class EditorPage {
  readonly s = inject(EditorState);
  private readonly toasts = inject(Toasts);
  private readonly handoff = inject(Handoff);
  private readonly router = inject(Router);
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);
  readonly picker = viewChild.required(PagePicker);
  readonly passwordDialog = viewChild.required<Dialog>('pw');
  readonly discardDialog = viewChild.required<Dialog>('discard');
  readonly viewer = viewChild.required(Viewer);
  readonly bytes = bytes; readonly plural = plural; readonly mobile = mobile;
  readonly loading = signal(false);
  readonly saving = signal(false);
  readonly dropAt = signal<number | undefined>(undefined);
  readonly dragging = signal<ReadonlySet<number>>(new Set());
  readonly menu = signal<{ x: number; y: number } | undefined>(undefined);
  readonly insertMenu = signal(false);
  readonly pending = signal<Pending | undefined>(undefined);
  readonly passwordError = signal('');
  readonly pickerPdf = signal<PdfInfo | undefined>(undefined);
  private pickerPassword?: string;
  private afterDiscard?: () => void;
  readonly count = computed(() => this.s.selected().size);
  readonly name = computed(() => this.s.main()?.name ?? '');

  constructor() { const [f] = this.handoff.take().filter((x) => x.kind === 'pdf'); if (f) this.guard(() => void this.load({ path: f.path, purpose: 'open' })); }

  url(p: Sheet): string { return pageUrl(this.s.sources()[p.source].info.docId, p.index, this.s.zoom() > 240 ? 400 : 240); }
  /** Size of the sheet inside its square cell, before rotation. */
  box(p: Sheet): { w: number; h: number } { const z = this.s.zoom() - 24, k = z / Math.max(p.width, p.height); return { w: p.width * k, h: p.height * k }; }

  private guard(then: () => void): void {
    if (this.s.main() && this.s.dirty()) { this.afterDiscard = then; setTimeout(() => this.discardDialog().show()); } else then();
  }
  confirmDiscard(): void { this.discardDialog().close(); this.afterDiscard?.(); }
  async browse(purpose: Pending['purpose'] = 'open'): Promise<void> {
    this.insertMenu.set(false); this.menu.set(undefined);
    const [f] = await api.pickFiles(['pdf'], false);
    if (f) this.receive([f], purpose);
  }
  receive(files: FileInfo[], purpose: Pending['purpose'] = this.s.main() ? 'insert' : 'open'): void {
    const f = files[0];
    if (f.error) return this.toasts.show('bad', `“${f.name}”: ${f.error.message}`);
    if (files.length > 1) this.toasts.show('info', 'One PDF at a time here. Use Merge to combine several files.');
    if (purpose === 'open') this.guard(() => void this.load({ path: f.path, purpose })); else void this.load({ path: f.path, purpose });
  }
  async load(p: Pending, password?: string): Promise<void> {
    this.loading.set(true);
    let error: JobError | undefined;
    if (p.purpose === 'open') error = await this.s.open(p.path, password);
    else {
      const r = await api.openPdf(p.path, password);
      if (r.ok) { this.pickerPdf.set(r.value); this.pickerPassword = password; } else error = r.error;
    }
    this.loading.set(false);
    if (!error) {
      this.passwordDialog().close(); this.pending.set(p.purpose === 'open' ? undefined : p);
      if (p.purpose !== 'open') setTimeout(() => { this.picker().open(); this.picker().all(); });
    } else if (error.code === 'password-required' || error.code === 'password-wrong') {
      this.pending.set(p); this.passwordError.set(password ? error.message : '');
      if (!this.passwordDialog().open()) this.passwordDialog().show();
    } else this.toasts.show('bad', `“${nameOf(p.path)}”: ${error.message}`);
  }
  insertPicked(pages: number[]): void {
    const pdf = this.pickerPdf()!;
    this.s.insertPages(this.s.addSource(pdf, this.pickerPassword), pages.map((n) => n - 1), this.pending()?.purpose === 'replace');
    this.pending.set(undefined);
  }

  /** Without a keyboard, every tap adds a page to the selection or takes it away. */
  click(e: MouseEvent, p: Sheet): void { this.s.select(p.uid, e.shiftKey ? 'range' : e.ctrlKey || e.metaKey || mobile ? 'toggle' : 'one'); }
  /** Moves the selected pages one place, for screens where pages cannot be dragged. */
  nudge(by: 1 | -1): void {
    const at = this.s.pages().flatMap((p, i) => (this.s.selected().has(p.uid) ? [i] : [])), to = by < 0 ? at[0] - 1 : at.at(-1)! + 2;
    if (to >= 0 && to <= this.s.pages().length) this.s.move(this.s.selected(), to);
  }
  one(p: Sheet): ReadonlySet<number> { return new Set([p.uid]); }
  readonly view = () => { const [p] = this.s.selection(); if (p) this.viewer().show(this.s.pages().indexOf(p)); };
  readonly rotateRight = () => this.s.rotate(90);
  readonly duplicate = () => this.s.duplicate();
  readonly pathName = nameOf;
  only(p: Sheet): ReadonlySet<number> { return this.s.selected().has(p.uid) ? this.s.selected() : new Set([p.uid]); }
  context(e: MouseEvent, p: Sheet): void {
    e.preventDefault();
    if (!this.s.selected().has(p.uid)) this.s.select(p.uid, 'one');
    this.menu.set({ x: Math.min(e.clientX, innerWidth - 230), y: Math.min(e.clientY, innerHeight - 330) });
  }
  remove(uids = this.s.selected()): void {
    this.menu.set(undefined);
    const n = uids.size;
    if (!n) return;
    if (this.s.remove(uids)) this.toasts.show('info', `${plural(n, 'page')} deleted`, { label: 'Undo', run: () => this.s.undo() });
    else this.toasts.show('bad', 'A document needs at least one page.');
  }
  run(action: () => void): void { this.menu.set(undefined); this.insertMenu.set(false); action(); }

  dragStart(e: DragEvent, p: Sheet): void {
    const set = this.only(p);
    if (!this.s.selected().has(p.uid)) this.s.select(p.uid, 'one');
    e.dataTransfer!.effectAllowed = 'move';
    e.dataTransfer!.setData('text/x-docly-page', String(p.uid));
    if (set.size > 1) {
      const ghost = Object.assign(document.createElement('div'), { className: 'drag-ghost', textContent: plural(set.size, 'page') });
      this.host.nativeElement.append(ghost); e.dataTransfer!.setDragImage(ghost, 20, 20); setTimeout(() => ghost.remove());
    }
    // Changing the DOM during dragstart cancels the drag in Chromium.
    setTimeout(() => this.dragging.set(set));
  }
  dragOver(e: DragEvent, index: number): void {
    if (!e.dataTransfer?.types.includes('text/x-docly-page')) return;
    e.preventDefault();
    const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
    this.dropAt.set(e.clientX > r.left + r.width / 2 ? index + 1 : index);
    const grid = this.host.nativeElement.querySelector('.grid')!, g = grid.getBoundingClientRect();
    if (e.clientY < g.top + 60) grid.scrollBy(0, -18); else if (e.clientY > g.bottom - 60) grid.scrollBy(0, 18);
  }
  drop(e: DragEvent): void {
    if (!e.dataTransfer?.types.includes('text/x-docly-page')) return;
    e.preventDefault();
    const to = this.dropAt(), uids = this.dragging().size ? this.dragging() : this.s.selected();
    this.dragEnd();
    if (to !== undefined && uids.size) this.s.move(uids, to);
  }
  dragEnd(): void { this.dropAt.set(undefined); this.dragging.set(new Set()); }

  async save(extract = false): Promise<void> {
    this.menu.set(undefined);
    const main = this.s.main()!;
    const pages = extract ? this.s.selection() : this.s.pages();
    const target = await api.pickSavePath(`${stem(main.path)}${extract ? ' - extract' : ' - edited'}.pdf`, main.path);
    if (!target) return;
    this.saving.set(true);
    const error = await this.s.write(target, pages);
    this.saving.set(false);
    if (error) return this.toasts.show('bad', [error.message, error.hint].filter(Boolean).join(' '));
    this.toasts.show('ok', `${extract ? 'Extracted' : 'Saved'} “${nameOf(target)}”`, { label: 'Open', run: () => void api.openPath(target) });
    if (extract) return;
    // If a source file was replaced, its old page numbers no longer apply: continue from the new file.
    if (this.s.sources().some((x) => pathKey(x.info.path) === pathKey(target))) await this.s.open(target); else this.s.markSaved();
  }
  close(): void { this.guard(() => this.s.close()); }
  back(): void { void this.router.navigateByUrl('/category/organize'); }

  @HostListener('document:click') closeMenus(): void { this.menu.set(undefined); this.insertMenu.set(false); }
  @HostListener('document:keydown', ['$event']) key(e: KeyboardEvent): void {
    if (!this.s.main() || document.querySelector('dialog[open]') || (e.target as HTMLElement).matches('input, textarea, select')) return;
    const k = e.key.toLowerCase();
    const run = (f: () => void) => { e.preventDefault(); f(); };
    if (e.ctrlKey && k === 'z' && !e.shiftKey) run(() => this.s.undo());
    else if (e.ctrlKey && (k === 'y' || (k === 'z' && e.shiftKey))) run(() => this.s.redo());
    else if (e.ctrlKey && k === 'a') run(() => this.s.selectAll());
    else if (e.ctrlKey && k === 's') run(() => void this.save());
    else if (e.ctrlKey && k === 'd') run(() => this.s.duplicate());
    else if (k === 'delete') run(() => this.remove());
    else if (k === 'escape') this.menu() ? this.menu.set(undefined) : this.s.selectNone();
    else if (['arrowleft', 'arrowright', 'arrowup', 'arrowdown'].includes(k)) run(() => this.arrow(k, e.shiftKey));
    else if (k === ' ' || k === 'enter') { const [p] = this.s.selection(); if (p && !(e.target as HTMLElement).closest('.toolbar')) run(() => this.viewer().show(this.s.pages().indexOf(p))); }
  }
  private arrow(key: string, extend: boolean): void {
    const cells = [...this.host.nativeElement.querySelectorAll<HTMLElement>('.cell')];
    if (!cells.length) return;
    const top = cells[0].offsetTop, perRow = cells.findIndex((c) => c.offsetTop !== top);
    const step = { arrowleft: -1, arrowright: 1, arrowup: -(perRow < 0 ? cells.length : perRow), arrowdown: perRow < 0 ? cells.length : perRow }[key]!;
    const l = this.s.pages(), active = l.findIndex((p) => p.uid === Number((document.activeElement as HTMLElement)?.dataset?.['uid']));
    const from = active >= 0 ? active : l.findIndex((p) => this.s.selected().has(p.uid));
    const to = from < 0 ? 0 : from + step;
    if (to < 0 || to >= l.length) return;
    this.s.select(l[to].uid, extend ? 'range' : 'one');
    cells[to].focus(); cells[to].scrollIntoView({ block: 'nearest' });
  }
}
