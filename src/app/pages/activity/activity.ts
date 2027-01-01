import { Component, computed, inject, signal } from '@angular/core';
import type { Job } from '../../../../shared/contracts';
import { api, mobile } from '../../state/api';
import { bytes, nameOf, plural } from '../../state/format';
import { JobsStore, Toasts } from '../../state/stores';
import { toolById } from '../../state/tools';
import { Icon, PasswordField } from '../../ui/controls';

const LATEST = 20;

@Component({
  selector: 'app-activity', imports: [Icon, PasswordField],
  template: `<div class="page"><div class="head"><div><h1>Activity</h1><p class="lead">The latest work since Docly was opened. This list is forgotten when you close Docly.</p></div>
      @if (jobs.active().length) { <button class="btn" (click)="cancelAll()"><app-icon name="stop" />Cancel all</button> } @if (finished()) { <button class="btn subtle" (click)="jobs.clearFinished()">Clear finished</button> }</div>
    @if (!jobs.all().length) { <div class="none"><app-icon name="activity" [size]="40" /><h2>Nothing here yet</h2><p class="muted">Conversions and edits show their progress on this page.</p></div> }
    @else { <ul class="card">@for (j of shown(); track j.id) { <li>
      <span class="tile"><app-icon [name]="icon(j)" /></span>
      <div class="info"><div class="ellipsis">{{ j.title }}</div><div class="small ellipsis" [class.t-bad]="j.status === 'failed'" [class.muted]="j.status !== 'failed'" [title]="text(j)">{{ tool(j) }} · {{ text(j) }}</div>
        @if (j.status === 'running') { <div class="progress"><i [style.width.%]="j.progress * 100"></i></div> }
        @if (locked(j)) { <app-password class="pw" action="Retry" (entered)="jobs.retry(j.id, $event)" /> }</div>
      @switch (j.status) {
        @case ('running') { <button class="btn" (click)="jobs.cancel([j.id])">Cancel</button> } @case ('queued') { <button class="btn" (click)="jobs.cancel([j.id])">Cancel</button> }
        @case ('done') { <app-icon name="checkCircle" class="t-ok" />@if (j.result!.outputs.length) { <button class="btn subtle icon" title="Open" aria-label="Open" (click)="open(j)"><app-icon name="open" /></button><button class="btn subtle icon" [title]="mobile ? 'Share' : 'Show in folder'" [attr.aria-label]="mobile ? 'Share' : 'Show in folder'" (click)="reveal(j)"><app-icon [name]="mobile ? 'share' : 'folder'" /></button> } }
        @default { <app-icon [name]="j.status === 'failed' ? 'error' : 'info'" [class]="j.status === 'failed' ? 't-bad' : 'muted'" /><button class="btn subtle" (click)="jobs.retry(j.id)"><app-icon name="retry" />Retry</button> }
      }</li> }</ul>
      @if (hidden()) { <button class="btn subtle more" (click)="everything.set(true)">Show {{ hidden() }} older</button> } }</div>`,
  styleUrl: '../page.scss',
  styles: `.head { display: flex; gap: 8px; align-items: center; margin-bottom: 20px; > div { flex: 1; } } ul { list-style: none; margin: 0; padding: 4px; } li { display: flex; align-items: center; gap: 12px; min-height: 64px; padding: 8px 12px; } li + li { border-top: 1px solid var(--line); } .info { flex: 1; min-width: 0; } .progress { margin-top: 6px; } .more { margin-top: 10px; } .pw { display: block; max-width: 340px; margin-top: 6px; } @media (max-width: 840px), (max-height: 480px) { .head { flex-wrap: wrap; > div { flex: 1 0 100%; } } li { gap: 8px; padding: 8px; } .tile { width: 34px; height: 34px; } } .none { text-align: center; display: grid; justify-items: center; gap: 6px; padding: 110px 0; app-icon { color: var(--accent-text); margin-bottom: 8px; } }`,
})
export class ActivityPage {
  readonly jobs = inject(JobsStore);
  private readonly toasts = inject(Toasts);
  readonly mobile = mobile;
  readonly everything = signal(false);
  /** Work in progress, and the latest results. */
  readonly shown = computed(() => { let done = 0; return this.jobs.all().filter((j) => j.status === 'queued' || j.status === 'running' || ++done <= LATEST || this.everything()); });
  readonly hidden = computed(() => this.jobs.all().length - this.shown().length);
  readonly finished = computed(() => this.jobs.all().length > this.jobs.active().length);
  tool(j: Job): string { return toolById(j.operation)?.title ?? 'Page editor'; }
  icon(j: Job) { return toolById(j.operation)?.icon ?? 'grid'; }
  text(j: Job): string {
    if (j.status !== 'done') return j.message;
    const o = j.result!.outputs;
    if (!o.length) return j.result!.notes[0] ?? 'Nothing to change';
    return o.length === 1 ? `${nameOf(o[0].path)} · ${bytes(o[0].size)}` : `${plural(o.length, 'file')} · ${bytes(j.result!.outputSize)}`;
  }
  locked(j: Job): boolean { return j.status === 'failed' && ['password-required', 'password-wrong', 'restricted'].includes(j.error!.code) && j.inputs.length === 1; }
  cancelAll(): void { this.jobs.cancel(this.jobs.active().map((j) => j.id)); }
  async open(j: Job): Promise<void> { const o = j.result!.outputs; const e = await api.openPath(o.length > 1 ? j.result!.folder : o[0].path); if (e) this.toasts.show('bad', e); }
  reveal(j: Job): void { void api.showInFolder(j.result!.outputs[0].path); }
}
