import { EngineError } from '../../electron/main/engine-error';
import type { JobRequest, JobResult, Logo, LogoDetail, PageText, PdfInfo, SignatureArt, SignatureSource } from '../../shared/contracts';
import type { EngineRequest } from '../../shared/engine-protocol';
import type { Files, FromWorker, ToWorker } from '../protocol';

type OmitId<T> = T extends { id: string } ? Omit<T, 'id'> : never;
interface Pending { resolve(v: unknown): void; reject(e: unknown): void; onProgress?: (f: number, m: string) => void }
export interface Finished { result: JobResult; files: Files }
/** How long a cancelled job may take to stop by itself. */
const PATIENCE = 2_000;

/** Owns one engine worker, like EngineHost on the desktop. A crash fails the work in progress and the next request starts a new worker. */
export class Engine {
  private worker?: Worker;
  private readonly pending = new Map<string, Pending>();
  /** `files` are the documents that the user chose. Every new worker gets them all. */
  constructor(private readonly name: string, private readonly files: ReadonlyMap<string, Blob>) {}

  private start(): Worker {
    if (this.worker) return this.worker;
    const worker = new Worker('engine.js', { name: this.name });
    worker.onmessage = ({ data }: MessageEvent<FromWorker>) => this.receive(data);
    worker.onerror = (e) => { e.preventDefault(); window.DoclyNative.log(`${this.name}: ${e.message}`); this.stop(new EngineError({ code: 'internal', message: 'This file made the document engine stop.', hint: 'It may be damaged or need more memory than this device has. Other files are not affected.' })); };
    this.worker = worker;
    this.mount([...this.files]);
    return worker;
  }
  private stop(reason: EngineError): void {
    this.worker?.terminate();
    this.worker = undefined;
    const failed = [...this.pending.values()];
    this.pending.clear();
    for (const p of failed) p.reject(reason);
  }
  private receive(m: FromWorker): void {
    const p = this.pending.get(m.id);
    if (!p) return;
    if (m.type === 'progress') return p.onProgress?.(m.fraction, m.message);
    this.pending.delete(m.id);
    if (m.type === 'ok') return p.resolve(m.files ? { result: m.value, files: m.files } : m.value);
    if (['internal', 'conversion', 'corrupted'].includes(m.error.code)) window.DoclyNative.log(`${this.name} ${m.error.code}: ${m.detail}`);
    p.reject(new EngineError(m.error));
  }
  private send<T>(message: OmitId<EngineRequest>, id: string = crypto.randomUUID(), onProgress?: Pending['onProgress']): Promise<T> {
    return new Promise<T>((resolve, reject) => {
      const worker = this.start();
      this.pending.set(id, { resolve: resolve as (v: unknown) => void, reject, onProgress });
      worker.postMessage({ id, ...message } as ToWorker);
    });
  }

  mount(files: Files): void { if (files.length) this.worker?.postMessage({ type: 'mount', files } satisfies ToWorker); }
  run(id: string, request: JobRequest, onProgress: (f: number, m: string) => void) { return this.send<Finished>({ type: 'run', request }, id, onProgress); }
  cancel(id: string): void {
    this.worker?.postMessage({ id, type: 'cancel' } satisfies ToWorker);
    // A long step does not listen. Only one job runs in this worker, so it can be replaced.
    setTimeout(() => { if (this.pending.has(id)) this.stop(new EngineError({ code: 'cancelled', message: 'Cancelled.' })); }, PATIENCE);
  }
  open(path: string, password?: string) { return this.send<PdfInfo>({ type: 'open', path, password }); }
  page(docId: string, index: number, width: number) { return this.send<Uint8Array>({ type: 'page', docId, index, width }); }
  text(docId: string, index: number) { return this.send<PageText>({ type: 'text', docId, index }); }
  signature(source: SignatureSource) { return this.send<SignatureArt>({ type: 'signature', source }); }
  logo(path: string) { return this.send<string>({ type: 'logo', path }); }
  split(path: string, detail: LogoDetail) { return this.send<Logo>({ type: 'split', path, detail }); }
  image(path: string, width: number) { return this.send<Uint8Array>({ type: 'image', path, width }); }
  async warm(): Promise<void> { await this.send({ type: 'warm' }).catch(() => {}); }
}
