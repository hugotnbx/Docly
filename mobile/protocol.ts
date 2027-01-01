import type { EngineReply, EngineRequest } from '../shared/engine-protocol';

/** Files travel as Blobs: handles to data that the browser keeps, not copies of it. */
export type Files = [path: string, data: Blob][];
export type ToWorker = EngineRequest | { type: 'mount'; files: Files };
/** `files` holds the documents a finished job made. */
export type FromWorker = EngineReply & { files?: Files };
/** Where new files are saved, inside the phone's storage. */
export const OUTPUT = '/Download/Docly';
