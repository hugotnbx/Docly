import { randomUUID } from 'node:crypto';
import { utilityProcess, type UtilityProcess } from 'electron';
import type { JobRequest, JobResult, Logo, LogoDetail, PageText, PdfInfo, SignatureArt, SignatureSource } from '../../shared/contracts';
import type { EngineReply, EngineRequest } from '../../shared/engine-protocol';
import { EngineError } from './engine-error';
import { log } from './logger';
import { paths } from './paths';

type OmitId<T> = T extends { id: string } ? Omit<T, 'id'> : never;
interface Pending { resolve(v: unknown): void; reject(e: unknown): void; onProgress?: (f: number, m: string) => void }

/** Owns one engine process. A crash fails the work in progress and the next request starts a fresh process. */
export class EngineHost {
  private child?: UtilityProcess;
  private readonly pending = new Map<string, Pending>();
  constructor(private readonly name: string) {}

  private process(): UtilityProcess {
    if (this.child) return this.child;
    const config = JSON.stringify({ vendorDir: paths.vendor(), wasmDir: paths.wasm(), tempDir: paths.temp(), fontsDir: paths.fonts(), modelFile: paths.model() });
    const child = utilityProcess.fork(paths.engine(), [config], { serviceName: `Docly ${this.name}`, stdio: ['ignore', 'pipe', 'pipe'] });
    child.stderr?.on('data', (d) => log('warn', `[${this.name}]`, String(d).trim()));
    child.stdout?.on('data', () => {});
    child.on('message', (m: EngineReply) => this.receive(m));
    child.on('exit', (code) => {
      if (this.child !== child) return;
      this.child = undefined;
      if (this.pending.size) log('error', `${this.name} engine stopped`, { code });
      const failed = [...this.pending.values()];
      this.pending.clear();
      for (const p of failed) p.reject(new EngineError({ code: 'internal', message: 'This file made the document engine stop.', hint: 'It may be damaged or need more memory than is available. Other files are not affected.' }));
    });
    return (this.child = child);
  }

  private receive(m: EngineReply): void {
    const p = this.pending.get(m.id);
    if (!p) return;
    if (m.type === 'progress') return p.onProgress?.(m.fraction, m.message);
    this.pending.delete(m.id);
    if (m.type === 'ok') return p.resolve(m.value);
    if (m.error.code === 'internal' || m.error.code === 'conversion' || m.error.code === 'corrupted') log('error', `[${this.name}] ${m.error.code}`, m.detail);
    p.reject(new EngineError(m.error));
  }

  private send<T>(message: OmitId<EngineRequest>, id: string = randomUUID(), onProgress?: Pending['onProgress']): Promise<T> {
    return new Promise<T>((resolve, reject) => {
      this.pending.set(id, { resolve: resolve as (v: unknown) => void, reject, onProgress });
      this.process().postMessage({ id, ...message });
    });
  }

  run(id: string, request: JobRequest, onProgress: (f: number, m: string) => void) { return this.send<JobResult>({ type: 'run', request }, id, onProgress); }
  cancel(id: string): void { this.child?.postMessage({ id, type: 'cancel' }); }
  open(path: string, password?: string) { return this.send<PdfInfo>({ type: 'open', path, password }); }
  page(docId: string, index: number, width: number) { return this.send<Uint8Array>({ type: 'page', docId, index, width }); }
  text(docId: string, index: number) { return this.send<PageText>({ type: 'text', docId, index }); }
  signature(source: SignatureSource) { return this.send<SignatureArt>({ type: 'signature', source }); }
  logo(path: string) { return this.send<string>({ type: 'logo', path }); }
  cutOut(path: string) { return this.send<Uint8Array>({ type: 'cutout', path }); }
  split(path: string, detail: LogoDetail) { return this.send<Logo>({ type: 'split', path, detail }); }
  image(path: string, width: number) { return this.send<Uint8Array>({ type: 'image', path, width }); }
  /** Starts the process ahead of the first file, which would otherwise wait for it. */
  async warm(): Promise<void> { await this.send({ type: 'warm' }).catch((e) => log('warn', `${this.name} engine did not warm up`, e)); }
  /** Ends the process, and with it any work in progress. */
  dispose(): void {
    const c = this.child, stopped = [...this.pending.values()];
    this.child = undefined;
    this.pending.clear();
    c?.kill();
    for (const p of stopped) p.reject(new EngineError({ code: 'cancelled', message: 'Cancelled.' }));
  }
}
