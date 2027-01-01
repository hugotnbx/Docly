/** Some tests make a document with LibreOffice, or open a result in it. The test program does that part on the computer. */
import { runProcess as real } from '../../mobile/engine/process';
import { mount, readBytes } from '../../mobile/engine/memfs';
let next = 0;
export const runProcess: typeof real = async (program, args, opts) => {
  if (!program.includes('soffice')) return real(program, args, opts);
  const input = args.at(-1)!, id = next++;
  const { name, data } = await new Promise<{ name: string; data: Uint8Array }>((resolve) => {
    const got = ({ data: d }: MessageEvent) => { if (d.office === id) { removeEventListener('message', got); resolve(d); } };
    addEventListener('message', got);
    postMessage({ office: id, name: input.slice(input.lastIndexOf('/') + 1), data: readBytes(input) });
  });
  mount(`${args[args.indexOf('--outdir') + 1]}/${name}`, data);
  return { code: 0, stdout: '', stderr: '', timedOut: false };
};
