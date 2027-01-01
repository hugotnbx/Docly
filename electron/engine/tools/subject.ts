import { existsSync } from 'node:fs';
import { stat } from 'node:fs/promises';
import type { InferenceSession } from 'onnxruntime-node';
import sharp from 'sharp';
import { config } from '../core/config';
import { DoclyError } from '../core/errors';
import { loadImage } from './images';

/*
 * Finds the subject of a photo with a neural network (ISNet) that runs on the processor of this computer.
 * The network always sees the photo as a square of this size; its answer is stretched back afterwards.
 */
export const SIDE = 1024;
const COUNT = SIDE * SIDE;
/** The network takes about 800 MB while it is loaded, so it goes when it has not been needed for a while. */
const IDLE = 60_000;
/** Saving, and returning to a photo, then need no new calculation. */
const REMEMBER = 12;
const MAX_PIXELS = 100_000_000;

/** `alpha`: how much of each point belongs to the subject. `front` and `back`: the colours of subject and background near each point. All SIDE x SIDE. */
export interface Subject { alpha: Uint8Array; front: Uint8Array; back: Uint8Array; width: number; height: number }

let session: Promise<InferenceSession> | undefined;
let rest: NodeJS.Timeout | undefined;
async function network(): Promise<InferenceSession> {
  const file = config().modelFile;
  if (!file || !existsSync(file)) throw new DoclyError('not-found', 'The AI model for removing backgrounds is not installed.', 'Open “Remove background” to download it.');
  const { InferenceSession: Session } = require('onnxruntime-node') as typeof import('onnxruntime-node');
  // Without these settings the runtime reserves far more memory than it needs.
  session ??= Session.create(file, { enableCpuMemArena: false, enableMemPattern: false });
  try { return await session; } catch (cause) {
    session = undefined;
    throw new DoclyError('conversion', 'The AI model could not be started.', 'Close other programs and try again. If that does not help, remove the model in Settings and download it again.', { cause });
  }
}
function sleepLater(): void {
  clearTimeout(rest);
  rest = setTimeout(() => { const old = session; session = undefined; void old?.then((s) => s.release()).catch(() => {}); }, IDLE);
  rest.unref?.();
}

let turn: Promise<unknown> = Promise.resolve();
const known = new Map<string, Promise<Subject>>();
/** The subject of a photo. One photo is worked on at a time, and the last few answers are remembered. */
export async function findSubject(file: string): Promise<Subject> {
  const { size, mtimeMs } = await stat(file), key = `${file}|${size}|${mtimeMs}`;
  let found = known.get(key);
  if (!found) {
    found = turn.then(() => look(file));
    turn = found.catch(() => {});
    found.catch(() => known.delete(key));
  } else known.delete(key);
  known.set(key, found);
  if (known.size > REMEMBER) known.delete(known.keys().next().value!);
  return found;
}

async function look(file: string): Promise<Subject> {
  const image = await loadImage(file), { width, height } = image;
  if (width * height > MAX_PIXELS) throw new DoclyError('too-large', 'This photo is too large.', 'Photos of up to 100 megapixels can be used.');
  let rgb: Buffer;
  try { rgb = await image.frame(0).resize(SIDE, SIDE, { fit: 'fill' }).flatten({ background: '#ffffff' }).toColourspace('srgb').removeAlpha().raw().toBuffer(); }
  catch (cause) { throw new DoclyError('corrupted', 'This image is damaged and could not be read.', undefined, { cause }); }
  const input = new Float32Array(3 * COUNT);
  for (let i = 0; i < COUNT; i++) for (let c = 0; c < 3; c++) input[c * COUNT + i] = rgb[i * 3 + c] / 255 - 0.5;
  clearTimeout(rest);
  const net = await network(), { Tensor } = require('onnxruntime-node') as typeof import('onnxruntime-node');
  let answer: Float32Array;
  try {
    const name = net.outputNames[0], result = await net.run({ [net.inputNames[0]]: new Tensor('float32', input, [1, 3, SIDE, SIDE]) }, [name]);
    answer = result[name].data as Float32Array;
  } catch (cause) { throw new DoclyError('conversion', 'The background could not be removed.', 'There may not be enough free memory. Close other programs and try again.', { cause }); }
  finally { sleepLater(); }
  let high = 0;
  for (const v of answer) if (v > high) high = v;
  if (!(high >= 0.5)) throw new DoclyError('unsupported', 'No clear subject was found in this photo.', 'It works best with a person, an animal or an object that stands out from the background.');
  const alpha = new Uint8Array(COUNT);
  // The ends are cut off a little: what is almost nothing or almost everything would only be seen as haze.
  for (let i = 0; i < COUNT; i++) alpha[i] = 255 * Math.min(1, Math.max(0, (answer[i] / high - 0.06) / 0.88));
  return { alpha, width, height, front: nearby(rgb, alpha, false), back: nearby(rgb, alpha, true) };
}

/** Average colour around every point of only the subject, or only the background. */
function nearby(rgb: Uint8Array, alpha: Uint8Array, outside: boolean): Uint8Array {
  const share = new Float32Array(COUNT), out = new Uint8Array(3 * COUNT), sum = new Float32Array(COUNT);
  // A trace everywhere keeps the average defined where the other side fills the whole neighbourhood.
  // Points on the edge are a mixture of both, so they count much less than those that are fully inside.
  for (let i = 0; i < COUNT; i++) share[i] = 0.0001 + ((outside ? 255 - alpha[i] : alpha[i]) / 255) ** 4;
  const weight = blurred(share.slice());
  for (let c = 0; c < 3; c++) {
    for (let i = 0; i < COUNT; i++) sum[i] = rgb[i * 3 + c] * share[i];
    blurred(sum);
    for (let i = 0; i < COUNT; i++) out[i * 3 + c] = Math.min(255, sum[i] / weight[i] + 0.5);
  }
  return out;
}
/** Two box blurs in each direction, in place. */
function blurred(a: Float32Array, r = 7): Float32Array {
  const line = new Float32Array(SIDE);
  for (const [step, next] of [[1, SIDE], [SIDE, 1]]) for (let n = 0; n < SIDE; n++) for (let pass = 0; pass < 2; pass++) {
    const start = n * next, at = (i: number) => line[i < 0 ? 0 : i >= SIDE ? SIDE - 1 : i];
    for (let i = 0; i < SIDE; i++) line[i] = a[start + i * step];
    let sum = 0;
    for (let i = -r; i <= r; i++) sum += at(i);
    for (let i = 0; i < SIDE; i++) { a[start + i * step] = sum / (2 * r + 1); sum += at(i + r + 1) - at(i - r); }
  }
  return a;
}

/** The mask at another size. */
export const scaledAlpha = (s: Subject, width: number, height: number): Promise<Buffer> =>
  sharp(s.alpha, { raw: { width: SIDE, height: SIDE, channels: 1 } }).resize(width, height, { fit: 'fill', kernel: 'cubic' }).toColourspace('b-w').raw().toBuffer();
