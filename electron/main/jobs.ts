import { randomUUID } from 'node:crypto';
import path from 'node:path';
import type { Job, JobRequest } from '../../shared/contracts';
import { EngineError } from './engine-error';
import type { EngineHost } from './engine-host';
import { log } from './logger';

export interface JobHooks { changed(job: Job): void; finished(job: Job): void; idle(batch: Job[]): void }
interface Entry { job: Job; request: JobRequest }

/** Runs a few jobs at a time, in order, and reports each change. */
export class JobQueue {
  private readonly entries = new Map<string, Entry>();
  private readonly waiting: string[] = [];
  private readonly active = new Set<string>();
  constructor(private readonly engine: Pick<EngineHost, 'run' | 'cancel'>, private readonly hooks: JobHooks, private readonly limit = 2) {}

  get busy(): boolean { return this.active.size + this.waiting.length > 0; }

  submit(requests: JobRequest[]): Job[] {
    const batchId = randomUUID();
    const jobs = requests.map((request) => {
      const names = request.inputs.map((i) => path.basename(i.path));
      const job: Job = {
        id: randomUUID(), batchId, operation: request.operation, status: 'queued', progress: 0, message: 'Waiting', createdAt: Date.now(),
        title: names.length > 1 ? `${names[0]} and ${names.length - 1} more` : (names[0] ?? ''),
        inputs: request.inputs.map((i) => ({ path: i.path, name: path.basename(i.path) })),
      };
      this.entries.set(job.id, { job, request });
      this.waiting.push(job.id);
      return { ...job };
    });
    this.trim();
    setImmediate(() => this.pump());
    return jobs;
  }

  cancel(id: string): void {
    const entry = this.entries.get(id);
    if (!entry) return;
    const at = this.waiting.indexOf(id);
    if (at >= 0) {
      this.waiting.splice(at, 1);
      this.finish(entry, { status: 'cancelled', message: 'Cancelled', error: undefined });
    } else if (this.active.has(id)) {
      this.update(entry, { message: 'Cancelling' });
      this.engine.cancel(id);
    }
  }

  retry(id: string, password?: string): Job | null {
    const entry = this.entries.get(id);
    if (!entry || !['failed', 'cancelled'].includes(entry.job.status)) return null;
    if (password !== undefined) entry.request = { ...entry.request, inputs: entry.request.inputs.map((i) => ({ ...i, password: i.password || password })) };
    if (password !== undefined && entry.request.inputs.length === 1) entry.request.inputs[0].password = password;
    this.waiting.push(id);
    this.update(entry, { status: 'queued', progress: 0, message: 'Waiting', error: undefined, result: undefined });
    setImmediate(() => this.pump());
    return { ...entry.job };
  }

  private pump(): void {
    while (this.active.size < this.limit && this.waiting.length) void this.start(this.entries.get(this.waiting.shift()!)!);
  }

  private async start(entry: Entry): Promise<void> {
    const { job, request } = entry;
    this.active.add(job.id);
    this.update(entry, { status: 'running', message: 'Starting' });
    try {
      const result = await this.engine.run(job.id, request, (progress, message) => this.update(entry, { progress, message }));
      this.active.delete(job.id);
      this.finish(entry, { status: 'done', progress: 1, message: 'Done', result });
    } catch (e) {
      this.active.delete(job.id);
      const error = e instanceof EngineError ? e.error : { code: 'internal' as const, message: 'Something unexpected went wrong with this file.' };
      if (!(e instanceof EngineError)) log('error', 'job failed', e);
      this.finish(entry, error.code === 'cancelled' ? { status: 'cancelled', message: 'Cancelled' } : { status: 'failed', message: error.message, error });
    }
    this.pump();
  }

  private finish(entry: Entry, patch: Partial<Job>): void {
    this.update(entry, patch);
    // The result is final here: trouble with recent files or notifications must not turn it into a failure.
    this.safely(() => this.hooks.finished({ ...entry.job }));
    const batch = [...this.entries.values()].map((e) => e.job).filter((j) => j.batchId === entry.job.batchId);
    if (batch.every((j) => !['queued', 'running'].includes(j.status))) this.safely(() => this.hooks.idle(batch));
  }
  private safely(work: () => void): void { try { work(); } catch (e) { log('warn', 'after a job', e); } }
  private update(entry: Entry, patch: Partial<Job>): void {
    Object.assign(entry.job, patch);
    this.hooks.changed({ ...entry.job });
  }
  /** Finished jobs keep their request for retry; the oldest are forgotten so memory stays bounded. */
  private trim(): void {
    for (const [id, e] of this.entries) {
      if (this.entries.size <= 2000) break;
      if (!['queued', 'running'].includes(e.job.status)) this.entries.delete(id);
    }
  }
}
