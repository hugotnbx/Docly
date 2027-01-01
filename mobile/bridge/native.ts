import type { DoclyApi } from '../../shared/contracts';

/** What the Android side offers to the page. Implemented in Bridge.java; the tests bring their own. */
export interface Native {
  version(): string;
  /** A name that is still free in Download/Docly. `folder` is a subfolder, or empty. */
  freeName(folder: string, name: string, isFolder: boolean): string;
  /** Starts a file and gives its number, or a text that begins with "!" and explains the problem. */
  begin(folder: string, name: string): string;
  /** Adds base64 data. An empty answer means success. */
  write(id: string, base64: string): string;
  /** Finishes a file: its address on the device, or a text that begins with "!". */
  finish(id: string): string;
  /** Throws an unfinished or finished file away. */
  discard(idOrAddress: string): void;
  exists(address: string): boolean;
  open(address: string): boolean;
  openFolder(folder: string): boolean;
  share(addresses: string): boolean;
  /** Colours of the system bars. */
  dark(on: boolean): void;
  /** Keeps the screen on while Docly works. */
  busy(on: boolean): void;
  /** Files that other apps handed over: JSON list of { id, name }. Each is given once. */
  received(): string;
  log(text: string): void;
}
declare global { interface Window { docly: DoclyApi; DoclyNative: Native; doclyBack(): boolean; doclyReceived(): void } }
