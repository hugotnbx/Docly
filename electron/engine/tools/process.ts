import { spawn } from 'node:child_process';
import path from 'node:path';
import { cancelled } from '../core/errors';

export interface RunResult { code: number; stdout: string; stderr: string }

/** Runs a bundled program without a shell. Aborting kills it together with its children. */
export function runProcess(file: string, args: string[], opts: { signal?: AbortSignal; timeoutMs?: number; env?: Record<string, string> } = {}): Promise<RunResult & { timedOut: boolean }> {
  return new Promise((resolve, reject) => {
    if (opts.signal?.aborted) return reject(cancelled());
    const windows = process.platform === 'win32';
    // On Linux the program leads its own process group, so its children can be stopped with it.
    const child = spawn(file, args, { windowsHide: true, detached: !windows, stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, ...opts.env } });
    const out: Buffer[] = [];
    const err: Buffer[] = [];
    let timedOut = false;
    child.stdout.on('data', (d) => out.push(d));
    child.stderr.on('data', (d) => err.push(d));
    const kill = () => {
      if (child.pid === undefined || child.exitCode !== null) return;
      if (!windows) { try { process.kill(-child.pid, 'SIGKILL'); } catch { child.kill('SIGKILL'); } return; }
      const taskkill = path.join(process.env['SystemRoot'] ?? 'C:\\Windows', 'System32', 'taskkill.exe');
      spawn(taskkill, ['/pid', String(child.pid), '/T', '/F'], { windowsHide: true, stdio: 'ignore' }).on('error', () => child.kill());
    };
    const timer = opts.timeoutMs ? setTimeout(() => { timedOut = true; kill(); }, opts.timeoutMs) : undefined;
    opts.signal?.addEventListener('abort', kill, { once: true });
    const cleanup = () => { clearTimeout(timer); opts.signal?.removeEventListener('abort', kill); };
    child.on('error', (e) => { cleanup(); reject(e); });
    child.on('close', (code) => {
      cleanup();
      if (opts.signal?.aborted) return reject(cancelled());
      resolve({ code: code ?? -1, stdout: Buffer.concat(out).toString('utf8'), stderr: Buffer.concat(err).toString('utf8'), timedOut });
    });
  });
}
