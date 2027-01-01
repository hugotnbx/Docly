import { Injectable, computed, signal } from '@angular/core';
import { DEFAULT_SETTINGS, type FileInfo, type Job, type JobRequest, type RecentItem, type Settings } from '../../../shared/contracts';
import { api } from './api';

@Injectable({ providedIn: 'root' })
export class SettingsStore {
  readonly value = signal<Settings>(DEFAULT_SETTINGS);
  readonly recents = signal<RecentItem[]>([]);
  readonly ready: Promise<void>;
  constructor() {
    const dark = (d: boolean) => document.documentElement.setAttribute('data-theme', d ? 'dark' : 'light');
    api.onTheme(dark);
    this.ready = Promise.all([api.getSettings().then((s) => this.value.set(s)), api.isDark().then(dark), this.refreshRecents()]).then(() => undefined);
  }
  async patch(patch: Partial<Settings>): Promise<void> {
    this.value.set(await api.setSettings(patch));
    if ('showRecents' in patch) await this.refreshRecents();
  }
  async refreshRecents(): Promise<void> { this.recents.set(await api.getRecents()); }
  async clearRecents(): Promise<void> { await api.clearRecents(); this.recents.set([]); }
}

/** Pages with work that is not saved yet. Docly asks before closing while there is any. */
@Injectable({ providedIn: 'root' })
export class Unsaved {
  private readonly names = new Map<string, string>();
  set(page: string, name: string): void { this.names.set(page, name); void api.setUnsaved([...this.names.values()].find(Boolean) ?? ''); }
}

export interface Toast { id: number; kind: 'ok' | 'bad' | 'info'; text: string; action?: { label: string; run: () => void } }
@Injectable({ providedIn: 'root' })
export class Toasts {
  readonly list = signal<Toast[]>([]);
  private next = 1;
  show(kind: Toast['kind'], text: string, action?: Toast['action']): void {
    const id = this.next++;
    this.list.update((l) => [...l.slice(-2), { id, kind, text, action }]);
    setTimeout(() => this.dismiss(id), action || kind === 'bad' ? 9000 : 4500);
  }
  dismiss(id: number): void { this.list.update((l) => l.filter((t) => t.id !== id)); }
}

@Injectable({ providedIn: 'root' })
export class JobsStore {
  private readonly map = signal<ReadonlyMap<string, Job>>(new Map());
  readonly all = computed(() => [...this.map().values()].reverse());
  readonly active = computed(() => this.all().filter((j) => j.status === 'queued' || j.status === 'running'));
  private readonly waiters = new Map<string, (job: Job) => void>();
  constructor(private readonly settings: SettingsStore) {
    api.onJob((job) => {
      this.put(job);
      if (['done', 'failed', 'cancelled'].includes(job.status)) {
        this.waiters.get(job.id)?.(job);
        this.waiters.delete(job.id);
        if (job.status === 'done') void this.settings.refreshRecents();
      }
    });
  }
  private put(job: Job): void { this.map.update((m) => new Map(m).set(job.id, job)); }
  get(id: string | undefined): Job | undefined { return id ? this.map().get(id) : undefined; }
  async submit(requests: JobRequest[]): Promise<Job[]> {
    const jobs = await api.submit(requests);
    // Events may already have arrived with newer states.
    for (const j of jobs) if (!this.map().has(j.id)) this.put(j);
    return jobs;
  }
  /** Submits one job and waits for its final state. */
  async run(request: JobRequest): Promise<Job> { return (await this.runAll([request]))[0]; }
  async runAll(requests: JobRequest[]): Promise<Job[]> {
    return Promise.all((await this.submit(requests)).map((job) => {
      const now = this.map().get(job.id);
      if (now && ['done', 'failed', 'cancelled'].includes(now.status)) return now;
      return new Promise<Job>((resolve) => this.waiters.set(job.id, resolve));
    }));
  }
  cancel(ids: string[]): void { void api.cancel(ids); }
  retry(id: string, password?: string): void { void api.retry(id, password); }
  clearFinished(): void { this.map.update((m) => new Map([...m].filter(([, j]) => j.status === 'queued' || j.status === 'running'))); }
}

/** Files on their way from Home or the shell to the tool that will receive them. */
@Injectable({ providedIn: 'root' })
export class Handoff {
  readonly files = signal<FileInfo[]>([]);
  take(): FileInfo[] { const f = this.files(); this.files.set([]); return f; }
}
