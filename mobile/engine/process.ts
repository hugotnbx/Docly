import createQpdf, { type QpdfModule } from 'qpdf-program';
import { DoclyError, cancelled } from '../../electron/engine/core/errors';
import type { RunResult } from '../../electron/engine/tools/process';
import { existsSync, mount, promises, readBytes, statSync } from './memfs';

let compiled: Promise<WebAssembly.Module> | undefined;
/** A program expects to start with clean memory, so every run gets its own instance. Compiling happens once. */
async function load(out: string[], err: string[]): Promise<QpdfModule> {
  const module = await (compiled ??= fetch('qpdf.wasm').then(async (r) => WebAssembly.compile(await r.arrayBuffer())));
  return createQpdf({
    print: (line) => out.push(line), printErr: (line) => err.push(line),
    instantiateWasm: (imports, ready) => { void WebAssembly.instantiate(module, imports).then((instance) => ready(instance, module)); return {}; },
  });
}

const folder = (p: string) => p.slice(0, p.lastIndexOf('/')) || '/';
function makeFolders(fs: QpdfModule['FS'], file: string): void {
  for (let at = file.indexOf('/', 1); at > 0; at = file.indexOf('/', at + 1)) if (!fs.analyzePath(file.slice(0, at)).exists) fs.mkdir(file.slice(0, at));
}

/** Stands in for the program runner of the desktop version. Only qpdf exists here, as WebAssembly. */
export async function runProcess(program: string, [argFile]: string[], opts: { signal?: AbortSignal } = {}): Promise<RunResult & { timedOut: boolean }> {
  if (!program.includes('qpdf')) throw new DoclyError('unsupported', 'Office documents can only be converted in Docly for Windows and Linux.');
  const args = String(await promises.readFile(argFile.slice(1), 'utf8')).split('\n');
  const inputs = [...new Set(args.filter((a) => a.startsWith('/') && existsSync(a) && statSync(a).isFile()))];
  const target = args.at(-1)!, writes = target.startsWith('/') && !inputs.includes(target);
  const out: string[] = [], err: string[] = [], { FS, callMain } = await load(out, err);
  if (opts.signal?.aborted) throw cancelled();
  let code: number;
  try {
    for (const p of inputs) { makeFolders(FS, p); FS.writeFile(p, readBytes(p)); }
    makeFolders(FS, argFile.slice(1)); FS.writeFile(argFile.slice(1), args.join('\n'));
    if (writes) makeFolders(FS, target);
    const before = new Set(writes ? FS.readdir(folder(target)) : []);
    try { code = callMain([argFile]) ?? 0; } catch (e) {
      if (typeof (e as { status?: unknown }).status !== 'number') throw e;
      code = (e as { status: number }).status;
    }
    // Splitting makes several files next to the name that was asked for.
    if (writes) for (const name of FS.readdir(folder(target))) if (!before.has(name)) mount(`${folder(target)}/${name}`, FS.readFile(`${folder(target)}/${name}`));
  } catch (cause) {
    throw new DoclyError('too-large', 'This document needs more memory than is available.', 'Close other apps and try again, or use Docly on a computer.', { cause });
  }
  return { code, stdout: out.join('\n'), stderr: err.join('\n'), timedOut: false };
}
