import { Injectable, computed, inject, signal, type WritableSignal } from '@angular/core';
import type { FileInfo, InputFile, JobError, JobRequest, OperationId, PdfInfo } from '../../../shared/contracts';
import { api } from './api';
import { pathKey, stem } from './format';
import { JobsStore, SettingsStore } from './stores';
import { defaultOptions, hasOwnPage, toolById, type Tool } from './tools';

export interface Item { id: number; file: FileInfo; info?: PdfInfo; loading?: boolean; error?: JobError; password?: string; pages?: string; jobId?: string }

/** Files, options and results of one tool. Kept while Docly runs, so leaving a page loses nothing. */
export class ToolState {
  private next = 1;
  readonly items = signal<Item[]>([]);
  readonly options: WritableSignal<Record<string, any>>;
  /** "choice" tools: one result for all files, or one each. */
  readonly together = signal(true);
  readonly outputDir = signal('');
  readonly jobId = signal<string | undefined>(undefined);
  readonly submitted = signal(false);

  constructor(readonly tool: Tool, private readonly jobs: JobsStore, private readonly settings: SettingsStore) {
    this.options = signal(defaultOptions(tool.id as OperationId, settings.value()) as Record<string, any>);
  }
  readonly combined = computed(() => this.tool.mode === 'together' || (this.tool.mode === 'choice' && this.together()));
  readonly myJobs = computed(() => {
    const ids = this.combined() ? [this.jobId()] : this.items().map((i) => i.jobId);
    return ids.map((id) => this.jobs.get(id)).filter((j) => j !== undefined);
  });
  readonly running = computed(() => this.myJobs().some((j) => j.status === 'queued' || j.status === 'running'));
  readonly locked = computed(() => this.items().some((i) => i.error?.code === 'password-required' || i.error?.code === 'password-wrong'));

  set(patch: Record<string, unknown>): void { this.options.update((o) => ({ ...o, ...patch })); this.invalidate(); }
  /** Changing anything makes earlier results outdated, so the action button becomes available again. */
  invalidate(): void { if (!this.running()) this.submitted.set(false); }

  add(files: FileInfo[]): void {
    const known = new Set(this.tool.id === 'merge' || this.tool.id === 'images-to-pdf' ? [] : this.items().map((i) => pathKey(i.file.path)));
    const fresh = files.filter((f) => !known.has(pathKey(f.path))).map((file): Item => ({ id: this.next++, file, loading: file.kind === 'pdf' }));
    this.items.update((l) => [...l, ...fresh]);
    this.invalidate();
    for (const i of fresh) if (i.file.kind === 'pdf') void this.inspect(i.id);
  }
  async inspect(id: number, password?: string): Promise<void> {
    const item = this.items().find((i) => i.id === id);
    if (!item) return;
    const r = await api.openPdf(item.file.path, password);
    this.patch(id, r.ok ? { info: r.value, loading: false, error: undefined, password } : { loading: false, error: r.error });
    if (r.ok && this.tool.id === 'metadata' && this.items().length === 1) {
      const { title, author, subject, keywords } = r.value.metadata;
      this.options.set({ values: { title, author, subject, keywords } });
    }
  }
  patch(id: number, patch: Partial<Item>): void { this.items.update((l) => l.map((i) => (i.id === id ? { ...i, ...patch } : i))); }
  remove(id: number): void { this.items.update((l) => l.filter((i) => i.id !== id)); this.invalidate(); }
  clear(): void { this.items.set([]); this.jobId.set(undefined); this.submitted.set(false); }
  move(from: number, to: number): void {
    this.items.update((l) => { const n = [...l]; const [x] = n.splice(from, 1); n.splice(to, 0, x); return n; });
    this.invalidate();
  }

  async submit(): Promise<void> {
    const s = this.settings.value();
    const op = this.tool.id as OperationId;
    const input = (i: Item): InputFile => ({ path: i.file.path, password: i.password, pages: i.pages });
    const outputDir = this.outputDir() || (s.outputMode === 'folder' ? s.outputFolder : '') || undefined;
    const base = { operation: op, options: structuredClone(this.options()) as JobRequest['options'], outputDir };
    this.submitted.set(true);
    if (this.combined()) {
      const items = this.items();
      const outputName = op === 'images-to-pdf' && items.length > 1 ? `${stem(items[0].file.path)} and ${items.length - 1} more` : undefined;
      const [job] = await this.jobs.submit([{ ...base, inputs: items.map(input), outputName }]);
      this.jobId.set(job.id);
    } else {
      const items = this.items().filter((i) => !i.error);
      const jobs = await this.jobs.submit(items.map((i) => ({ ...base, inputs: [input(i)] })));
      items.forEach((i, n) => this.patch(i.id, { jobId: jobs[n].id }));
    }
  }
}

@Injectable({ providedIn: 'root' })
export class ToolStates {
  private readonly states = new Map<string, ToolState>();
  private readonly jobs = inject(JobsStore);
  private readonly settings = inject(SettingsStore);
  get(id: string): ToolState | undefined {
    const tool = toolById(id);
    if (!tool || hasOwnPage(tool)) return undefined;
    if (!this.states.has(id)) this.states.set(id, new ToolState(tool, this.jobs, this.settings));
    return this.states.get(id);
  }
}
