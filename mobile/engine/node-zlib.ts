import { unzlibSync } from 'fflate';
export const inflateSync = (data: Uint8Array): Buffer => { const out = unzlibSync(data); return Buffer.from(out.buffer, out.byteOffset, out.byteLength); };
