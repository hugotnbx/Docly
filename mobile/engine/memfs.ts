/**
 * The few file functions the engine uses, on files that live in memory.
 * Files the user picked are Blobs: they are read from storage when needed instead of being loaded up front.
 */
type Entry = { dir: true } | { dir?: false; data: Uint8Array | Blob };
const entries = new Map<string, Entry>([['/', { dir: true }]]);
/** Files that ship with the app. They are fetched from it, and never leave the device. */
const APP = '/app/';

const clean = (p: string): string => {
  const out: string[] = [];
  for (const part of p.split('/')) if (part === '..') out.pop(); else if (part && part !== '.') out.push(part);
  return `/${out.join('/')}`;
};
const parent = (p: string) => p.slice(0, p.lastIndexOf('/')) || '/';
const fail = (code: string, p: string) => Object.assign(new Error(`${code}: ${p}`), { code });
function find(p: string): Entry {
  const e = entries.get(clean(p));
  if (!e) throw fail('ENOENT', p);
  return e;
}
function file(p: string): Uint8Array | Blob {
  const e = find(p);
  if (e.dir) throw fail('EISDIR', p);
  return e.data;
}
function put(p: string, data: Uint8Array | Blob): void {
  const key = clean(p), dir = entries.get(parent(key));
  if (!dir) throw fail('ENOENT', p);
  if (!dir.dir) throw fail('ENOTDIR', p);
  if (entries.get(key)?.dir) throw fail('EISDIR', p);
  entries.set(key, { data });
}
const inside = (p: string) => { const root = clean(p) === '/' ? '/' : `${clean(p)}/`; return [...entries.keys()].filter((k) => k !== '/' && k.startsWith(root)); };
const sizeOf = (d: Uint8Array | Blob) => (d instanceof Blob ? d.size : d.byteLength);

/** Makes a file available, together with the folders above it. */
export function mount(p: string, data: Uint8Array | Blob): void { mkdirSync(parent(clean(p)), { recursive: true }); put(p, data); }
/** Hands a finished file over: the browser can keep a Blob outside of the memory of this page. */
export function takeBlob(p: string): Blob {
  const data = file(p);
  entries.delete(clean(p));
  return data instanceof Blob ? data : new Blob([data as Uint8Array<ArrayBuffer>]);
}

export const constants = { W_OK: 2, COPYFILE_EXCL: 1 };
export const existsSync = (p: string): boolean => entries.has(clean(p));
export function statSync(p: string) {
  const e = find(p);
  return { size: e.dir ? 0 : sizeOf(e.data), isFile: () => !e.dir, isDirectory: () => !!e.dir };
}
export function mkdirSync(p: string, opts: { recursive?: boolean } = {}): void {
  const key = clean(p);
  if (entries.has(key)) { if (opts.recursive && entries.get(key)!.dir) return; throw fail('EEXIST', p); }
  if (opts.recursive) mkdirSync(parent(key), opts); else if (!find(parent(key)).dir) throw fail('ENOTDIR', p);
  entries.set(key, { dir: true });
}
export function mkdtempSync(prefix: string): string {
  const p = prefix + Math.random().toString(36).slice(2, 10);
  mkdirSync(p);
  return p;
}
export const readdirSync = (p: string): string[] => { if (!find(p).dir) throw fail('ENOTDIR', p); return inside(p).filter((k) => parent(k) === clean(p)).map((k) => k.slice(k.lastIndexOf('/') + 1)); };
export function rmSync(p: string, opts: { force?: boolean; recursive?: boolean } = {}): void {
  if (!existsSync(p)) { if (opts.force) return; throw fail('ENOENT', p); }
  if (find(p).dir && !opts.recursive) throw fail('EISDIR', p);
  for (const k of [...inside(p), clean(p)]) entries.delete(k);
}
export const rmdirSync = (p: string): void => { if (readdirSync(p).length) throw fail('ENOTEMPTY', p); entries.delete(clean(p)); };
export function writeFileSync(p: string, data: string | Uint8Array, encoding: BufferEncoding = 'utf8'): void {
  // A view on a larger buffer would keep all of it in memory, and could change afterwards.
  put(p, typeof data === 'string' ? Buffer.from(data, encoding) : Uint8Array.from(data));
}
export function readBytes(p: string): Uint8Array {
  const data = file(p);
  return data instanceof Blob ? new Uint8Array(new FileReaderSync().readAsArrayBuffer(data)) : data;
}

// Reading by position. PDFium asks for many small pieces, so picked files are read in larger blocks.
const BLOCK = 1 << 18;
const open = new Map<number, { data: Uint8Array | Blob; blocks: Map<number, Uint8Array> }>();
let next = 3;
export function openSync(p: string, flags = 'r'): number {
  if (flags === 'wx') { if (existsSync(p)) throw fail('EEXIST', p); put(p, new Uint8Array(0)); }
  open.set(next, { data: file(p), blocks: new Map() });
  return next++;
}
export const closeSync = (fd: number): void => void open.delete(fd);
export const fstatSync = (fd: number) => ({ size: sizeOf(open.get(fd)!.data) });
export function readSync(fd: number, target: Uint8Array, offset: number, length: number, position: number): number {
  const f = open.get(fd)!;
  if (!(f.data instanceof Blob)) {
    const part = f.data.subarray(position, position + length);
    target.set(part, offset);
    return part.length;
  }
  const n = Math.floor(position / BLOCK);
  let block = f.blocks.get(n);
  if (!block) {
    block = new Uint8Array(new FileReaderSync().readAsArrayBuffer(f.data.slice(n * BLOCK, (n + 1) * BLOCK)));
    if (f.blocks.size >= 32) f.blocks.delete(f.blocks.keys().next().value!);
    f.blocks.set(n, block);
  }
  const part = block.subarray(position - n * BLOCK, position - n * BLOCK + length);
  target.set(part, offset);
  return part.length;
}

export const promises = {
  constants,
  stat: async (p: string) => statSync(p),
  access: async (p: string) => void find(p),
  mkdir: async (p: string, opts?: { recursive?: boolean }) => mkdirSync(p, opts),
  mkdtemp: async (prefix: string) => mkdtempSync(prefix),
  readdir: async (p: string) => readdirSync(p),
  rm: async (p: string, opts?: { force?: boolean; recursive?: boolean }) => rmSync(p, opts),
  rmdir: async (p: string) => rmdirSync(p),
  async readFile(p: string, encoding?: string): Promise<Buffer | string> {
    let bytes: ArrayBuffer;
    if (p.startsWith(APP)) {
      const r = await fetch(p.endsWith('.ttf') ? `fonts/${p.slice(p.lastIndexOf('/') + 1)}` : p.slice(APP.length));
      if (!r.ok) throw fail('ENOENT', p);
      bytes = await r.arrayBuffer();
    } else {
      const data = file(p);
      bytes = data instanceof Blob ? await data.arrayBuffer() : (data.slice().buffer as ArrayBuffer);
    }
    return encoding ? Buffer.from(bytes).toString(encoding as BufferEncoding) : Buffer.from(bytes);
  },
  writeFile: async (p: string, data: string | Uint8Array, encoding?: BufferEncoding) => writeFileSync(p, data, encoding),
  async copyFile(from: string, to: string, mode = 0) {
    if (mode & constants.COPYFILE_EXCL && existsSync(to)) throw fail('EEXIST', to);
    put(to, file(from));
  },
  async rename(from: string, to: string) {
    const source = clean(from), target = clean(to), e = find(from);
    if (!e.dir) { put(to, e.data); if (source !== target) entries.delete(source); return; }
    for (const k of [source, ...inside(from)]) { entries.set(target + k.slice(source.length), entries.get(k)!); entries.delete(k); }
  },
  async open(p: string, flags = 'r') {
    const fd = openSync(p, flags);
    return {
      stat: async () => fstatSync(fd),
      async read(target: Uint8Array, offset: number, length: number, position: number) {
        let done = 0;
        for (let n = 1; done < length && n > 0; done += n) n = readSync(fd, target, offset + done, length - done, position + done);
        return { bytesRead: done };
      },
      close: async () => closeSync(fd),
    };
  },
};
