/** Test pictures are sometimes drawn as SVG, which only a page can open, so the worker asks for them. */
import real, { Sharp } from '../../mobile/engine/sharp';
export type { Sharp };
let next = 0;
class FromSvg extends Sharp {
  constructor(svg: string) {
    super(new Uint8Array(0));
    const id = next++;
    Object.assign(this, { loaded: new Promise<Uint8Array>((resolve) => {
      const got = ({ data }: MessageEvent) => { if (data.svg === id) { removeEventListener('message', got); resolve(data.png); } };
      addEventListener('message', got);
      postMessage({ svg: id, text: svg });
    }) });
  }
}
export default Object.assign((input: never, options?: never) => (Buffer.isBuffer(input) && (input as Buffer).toString('latin1', 0, 4) === '<svg' ? new FromSvg((input as Buffer).toString()) : real(input, options)), { cache: real.cache, concurrency: real.concurrency });
