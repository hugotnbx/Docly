declare class FileReaderSync { readAsArrayBuffer(blob: Blob): ArrayBuffer }
declare module '@jsquash/jpeg/codec/enc/mozjpeg_enc.js' {
  const factory: (options: object) => Promise<{ encode(data: Uint8Array, width: number, height: number, options: object): Uint8Array | null }>;
  export default factory;
}
/** qpdf itself, without the wrapper that its package puts around it. */
declare module 'qpdf-program' {
  export interface QpdfModule {
    FS: { writeFile(p: string, d: Uint8Array | string): void; readFile(p: string): Uint8Array; readdir(p: string): string[]; mkdir(p: string): void; analyzePath(p: string): { exists: boolean } };
    /** Gives the exit code, or throws something with a `status`. */
    callMain(args: string[]): number | undefined;
  }
  export default function create(options: {
    print(line: string): void; printErr(line: string): void;
    instantiateWasm(imports: WebAssembly.Imports, ready: (instance: WebAssembly.Instance, module: WebAssembly.Module) => void): object;
  }): Promise<QpdfModule>;
}
declare module '@jsquash/jpeg/meta.js' { export const defaultOptions: object }
