import { Component, computed, effect, inject, input, signal, untracked, viewChild } from '@angular/core';
import { RouterLink } from '@angular/router';
import type { FileInfo, Job } from '../../../../shared/contracts';
import { api, mobile } from '../../state/api';
import { bytes, folderOf, imageUrl, pageUrl, plural } from '../../state/format';
import { Handoff, JobsStore, SettingsStore, Toasts } from '../../state/stores';
import { ToolStates, type Item } from '../../state/tool-state';
import { DropTarget, Icon, PasswordField, Segmented, sortFiles } from '../../ui/controls';
import { PagePicker } from '../../ui/page-picker';
import { StampPreview } from './stamp-preview';
import { ToolOptions } from './tool-options';

@Component({
  selector: 'app-tool', imports: [Icon, DropTarget, PasswordField, Segmented, ToolOptions, PagePicker, StampPreview, RouterLink],
  templateUrl: './tool.html', styleUrls: ['../page.scss', './tool.scss'],
})
export class ToolPage {
  readonly id = input.required<string>();
  private readonly states = inject(ToolStates);
  private readonly toasts = inject(Toasts);
  private readonly handoff = inject(Handoff);
  readonly jobs = inject(JobsStore);
  readonly settings = inject(SettingsStore);
  readonly state = computed(() => this.states.get(this.id())!);
  readonly tool = computed(() => this.state().tool);
  readonly bytes = bytes;
  readonly plural = plural;
  readonly picker = viewChild(PagePicker);
  readonly pickFor = signal<Item | undefined>(undefined);
  readonly dragging = signal<number | undefined>(undefined);
  readonly target = signal<number | undefined>(undefined);
  readonly firstPdf = computed(() => this.state().items().find((i) => i.info)?.info);
  readonly totalSize = computed(() => this.state().items().reduce((n, i) => n + i.file.size, 0));
  readonly backLink = computed(() => (this.tool().category === 'optimize' ? '/' : `/category/${this.tool().category}`));

  readonly problem = computed(() => {
    const s = this.state(), items = s.items(), o = s.options();
    if (!items.length) return 'Add files to begin';
    if (s.combined() && s.locked()) return 'Unlock the protected files first';
    if (!s.combined() && items.every((i) => i.error)) return 'None of these files can be used';
    if (s.combined() && items.some((i) => i.error)) return 'Remove the files that cannot be used';
    if (this.id() === 'merge' && items.length < 2) return 'Add at least two PDFs';
    if (this.id() === 'watermark' && (o['type'] === 'text' ? !o['text'].trim() : !o['imagePath'])) return o['type'] === 'text' ? 'Enter the watermark text' : 'Choose a watermark image';
    if (this.id() === 'header-footer' && ![...o['header'], ...o['footer']].some((t: string) => t.trim())) return 'Enter some text';
    if (this.id() === 'page-numbers' && !o['format'].includes('{n}')) return 'The format needs {n}';
    if (this.id() === 'protect' && !o['openPassword'] && !o['ownerPassword']) return 'Enter a password';
    if (this.id() === 'split' && o['mode'] === 'ranges' && !o['ranges'].some((r: string) => r.trim())) return 'Enter a page range';
    return '';
  });
  readonly mobile = mobile;
  readonly job = computed(() => (this.state().combined() ? this.jobs.get(this.state().jobId()) : undefined));
  /** Summary of the last run. */
  readonly result = computed(() => {
    const s = this.state(), jobs = s.myJobs();
    if (!s.submitted() || !jobs.length || s.running()) return undefined;
    const done = jobs.filter((j) => j.status === 'done');
    const files = done.flatMap((j) => j.result!.outputs);
    return {
      total: jobs.length, done: done.length, failed: jobs.filter((j) => j.status === 'failed').length, cancelled: jobs.filter((j) => j.status === 'cancelled').length, files,
      folder: files.length ? done.find((j) => j.result!.outputs.length)!.result!.folder : '', notes: [...new Set(done.flatMap((j) => j.result!.notes))],
      error: jobs.length === 1 ? jobs[0].error : undefined,
      saved: this.id() === 'compress' && files.length ? done.filter((j) => j.result!.outputs.length).reduce((a, j) => [a[0] + j.result!.inputSize, a[1] + j.result!.outputSize], [0, 0]) : undefined,
    };
  });
  readonly overall = computed(() => { const j = this.state().myJobs(); return j.length ? j.reduce((n, x) => n + (['done', 'failed', 'cancelled'].includes(x.status) ? 1 : x.progress), 0) / j.length : 0; });

  constructor() {
    effect(() => { const state = this.state(); untracked(() => { const files = this.handoff.take(); if (files.length) state.add(sortFiles(files, state.tool.accepts).good); }); });
  }
  jobOf(i: Item): Job | undefined { return this.state().combined() ? undefined : this.jobs.get(i.jobId); }
  async browse(): Promise<void> { this.receive(await api.pickFiles(this.tool().accepts, true)); }
  receive(files: FileInfo[]): void {
    const { good, rejected } = sortFiles(files, this.tool().accepts);
    if (rejected.length) this.toasts.show('bad', `“${rejected[0].name}”: ${rejected[0].error?.message ?? 'this tool cannot use this type of file.'}`);
    this.state().add(good);
  }
  thumb(i: Item): string { return i.info ? pageUrl(i.info.docId, 0, 44) : i.file.kind === 'image' ? imageUrl(i.file.path, 44) : ''; }
  async run(): Promise<void> { try { await this.state().submit(); } catch { this.state().submitted.set(false); this.toasts.show('bad', 'The files could not be sent to the document engine.'); } }
  cancel(): void { this.jobs.cancel(this.state().myJobs().filter((j) => j.status === 'queued' || j.status === 'running').map((j) => j.id)); }
  retryFailed(): void { for (const j of this.state().myJobs()) if (j.status === 'failed' || j.status === 'cancelled') this.jobs.retry(j.id); }
  needsPassword(j?: Job): boolean { return !!j?.error && ['password-required', 'password-wrong', 'restricted'].includes(j.error.code); }
  async open(path: string): Promise<void> { const e = await api.openPath(path); if (e) this.toasts.show('bad', e); }
  reveal(path: string): void { void api.showInFolder(path); }
  percent(before: number, after: number): number { return Math.round((1 - after / before) * 100); }
  async chooseFolder(): Promise<void> { const f = await api.pickFolder(); if (f) this.state().outputDir.set(f); }
  readonly destination = computed(() => {
    const s = this.settings.value();
    if (mobile) return 'Download/Docly';
    return this.state().outputDir() || (s.outputMode === 'folder' && s.outputFolder ? s.outputFolder : 'Same folder as the original');
  });
  pick(item?: Item): void {
    this.pickFor.set(item);
    setTimeout(() => this.picker()?.open(item ? (item.pages ?? '') : this.state().options()['pages'] ?? ''));
  }
  picked(pages: number[]): void {
    const total = (this.pickFor()?.info ?? this.firstPdf())!.pages.length;
    const text = pages.length === total ? '' : this.format(pages);
    const item = this.pickFor();
    if (item) { this.state().patch(item.id, { pages: text }); this.state().invalidate(); }
    else if (this.id() === 'split') { const r = this.state().options()['ranges'].filter((x: string) => x.trim()); this.state().set({ ranges: [...r, this.format(pages)] }); }
    else this.state().set({ pages: text });
  }
  private format(p: number[]): string { const out: string[] = []; for (let i = 0; i < p.length; ) { let j = i; while (p[j + 1] === p[j] + 1) j++; out.push(i === j ? `${p[i]}` : `${p[i]}-${p[j]}`); i = j + 1; } return out.join(', '); }
  dragStart(e: DragEvent, i: number): void { if (!this.tool().sortable) return; this.dragging.set(i); e.dataTransfer!.effectAllowed = 'move'; e.dataTransfer!.setData('text/x-docly-row', String(i)); }
  dragOver(e: DragEvent, i: number): void {
    if (this.dragging() === undefined) return;
    e.preventDefault();
    const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
    this.target.set(e.clientY > r.top + r.height / 2 ? i + 1 : i);
  }
  dragEnd(commit: boolean): void {
    const [from, to] = [this.dragging(), this.target()];
    this.dragging.set(undefined); this.target.set(undefined);
    if (commit && from !== undefined && to !== undefined) this.state().move(from, to > from ? to - 1 : to);
  }
  folder = folderOf;
}
