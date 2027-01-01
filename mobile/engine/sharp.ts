/** The part of the sharp library that the engine uses, done with the browser's own image tools. */
import factory from '@jsquash/jpeg/codec/enc/mozjpeg_enc.js';
import { defaultOptions } from '@jsquash/jpeg/meta.js';
import { formatOf, plainJpeg, readMeta, readTiff, withDensity, writeTiff, type Meta, type Pixels } from './image-files';
import { promises } from './memfs';

type Raw = { width: number; height: number; channels: 1 | 2 | 3 | 4 };
interface Options { raw?: Raw; page?: number; limitInputPixels?: number | false; failOn?: string; ignoreIcc?: boolean; join?: object; create?: Raw & { background: string } }
type Input = string | Uint8Array | Uint8Array[] | Options;
interface Resize { width?: number | null; height?: number | null; fit?: 'cover' | 'contain' | 'fill' | 'inside'; withoutEnlargement?: boolean; background?: string; kernel?: string }
type Drawable = OffscreenCanvas | ImageBitmap;
/** A picture on its way through the steps, as pixels or as something that can be drawn. */
interface Picture { width: number; height: number; alpha: boolean; grey: boolean; data?: Uint8Array; drawable?: Drawable }
type Step = (p: Picture) => Picture;
type Output = { kind: 'raw' | 'png' | 'webp' | 'tiff' } | { kind: 'jpeg'; moz: boolean; fine: boolean };

// Larger pictures cannot be drawn by any browser.
const MAX_PIXELS = 268_000_000;
const context = (width: number, height: number, alpha = true) => {
  const c = new OffscreenCanvas(width, height).getContext('2d', { alpha, willReadFrequently: true });
  if (!c) throw new Error('This picture is over the pixel limit');
  return c;
};
function pixels(p: Picture): Uint8Array {
  if (p.data) return p.data;
  const c = context(p.width, p.height);
  c.drawImage(p.drawable!, 0, 0);
  const { data } = c.getImageData(0, 0, p.width, p.height);
  return (p.data = new Uint8Array(data.buffer));
}
function drawable(p: Picture): Drawable {
  if (p.drawable) return p.drawable;
  const c = context(p.width, p.height), d = p.data!;
  c.putImageData(new ImageData(new Uint8ClampedArray(d.buffer as ArrayBuffer, d.byteOffset, p.width * p.height * 4), p.width, p.height), 0, 0);
  return (p.drawable = c.canvas);
}
function draw(p: Picture, width: number, height: number, paint: (c: OffscreenCanvasRenderingContext2D, d: Drawable) => void, background?: string): Picture {
  const alpha = p.alpha && !background, c = context(width, height, alpha);
  if (background) { c.fillStyle = background; c.fillRect(0, 0, width, height); }
  c.imageSmoothingQuality = 'high';
  paint(c, drawable(p));
  return { width, height, alpha, grey: p.grey, drawable: c.canvas };
}

function fromRaw(data: Uint8Array, { width, height, channels }: Raw): Picture {
  const n = width * height;
  if (data.length < n * channels) throw new Error('The picture data is too short');
  if (channels === 4) return { width, height, alpha: true, grey: false, data: data.subarray(0, n * 4) };
  const out = new Uint8Array(n * 4), grey = channels < 3;
  for (let i = 0, s = 0, o = 0; i < n; i++, s += channels, o += 4) {
    out[o] = data[s]; out[o + 1] = data[grey ? s : s + 1]; out[o + 2] = data[grey ? s : s + 2]; out[o + 3] = channels === 2 ? data[s + 1] : 255;
  }
  return { width, height, alpha: channels === 2, grey, data: out };
}
/** Turns a picture the way its EXIF number says. Only needed for TIFF: the browser does the others itself. */
function turn(p: Picture, orientation: number): Picture {
  if (orientation <= 1 || orientation > 8) return p;
  const { width: w, height: h } = p, swap = orientation >= 5;
  const m = ([, , [-1, 0, 0, 1, w, 0], [-1, 0, 0, -1, w, h], [1, 0, 0, -1, 0, h], [0, 1, 1, 0, 0, 0], [0, 1, -1, 0, h, 0], [0, -1, -1, 0, h, w], [0, -1, 1, 0, 0, w]] as [number, number, number, number, number, number][])[orientation];
  return draw(p, swap ? h : w, swap ? w : h, (c, d) => { c.setTransform(...m); c.drawImage(d, 0, 0); });
}

/** One frame of an animation, complete as it would be shown. */
async function animation<T>(b: Uint8Array, format: string, use: (d: ImageDecoder) => Promise<T>): Promise<T> {
  const decoder = new ImageDecoder({ data: b.slice() as Uint8Array<ArrayBuffer>, type: `image/${format}` });
  try { await decoder.tracks.ready; await decoder.completed; return await use(decoder); } finally { decoder.close(); }
}

let encoder: ReturnType<typeof factory> | undefined;
async function mozjpeg(p: Picture, quality: number, fine: boolean): Promise<Uint8Array> {
  const module = await (encoder ??= factory({ locateFile: () => 'mozjpeg.wasm' }));
  const data = pixels(p);
  const out = module.encode(data, p.width, p.height, { ...defaultOptions, quality, color_space: p.grey ? 1 : 3, auto_subsample: false, chroma_subsample: fine ? 1 : 2 });
  if (!out) throw new Error('The picture could not be compressed');
  return new Uint8Array(out);
}

export class Sharp {
  private steps: Step[] = [];
  private upright = false;
  private output?: Output;
  private quality = 80;
  private density?: number;
  private loaded?: Promise<Uint8Array>;
  constructor(private readonly input: Input, private readonly options: Options = {}) {}

  private bytes(): Promise<Uint8Array> {
    return (this.loaded ??= (async () => {
      if (typeof this.input === 'string') return (await promises.readFile(this.input)) as Buffer;
      if (this.input instanceof Uint8Array) return this.input;
      throw new Error('Unsupported input');
    })());
  }
  private check(width: number, height: number): void {
    const limit = this.options.limitInputPixels;
    if (width * height > Math.min(MAX_PIXELS, typeof limit === 'number' ? limit : Infinity)) throw new Error('Input image exceeds pixel limit');
  }

  async metadata(): Promise<Partial<Meta> & { pages?: number; pageHeight?: number }> {
    if (this.options.raw) { const { width, height, channels } = this.options.raw; return { width, height, channels, hasAlpha: channels === 4 || channels === 2 }; }
    const b = await this.bytes(), meta = readMeta(b);
    if (meta.format === 'tiff') {
      const file = readTiff(b), { width, height, orientation, density, hasAlpha, samples } = file.page(0);
      return { ...meta, width, height, orientation, density, hasAlpha, channels: samples, pages: file.pages };
    }
    if (meta.width) return { ...meta, density: meta.density ?? 72 };
    const picture = await createImageBitmap(new Blob([b as Uint8Array<ArrayBuffer>]));
    const pages = meta.format === 'avif' ? 1 : await animation(b, meta.format, async (d) => d.tracks.selectedTrack!.frameCount);
    const { width, height } = picture;
    picture.close();
    return { ...meta, width, height, channels: 4, hasAlpha: true, pages };
  }

  private async load(): Promise<Picture> {
    const { raw, create, page = 0 } = this.options;
    const made = create ?? (this.input as Options).create;
    if (made) return draw({ width: 1, height: 1, alpha: false, grey: false, data: new Uint8Array(4) }, made.width, made.height, () => {}, made.background);
    const b = await this.bytes();
    if (raw) return fromRaw(b, raw);
    const format = formatOf(b);
    if (format === 'tiff') {
      const p = readTiff(b).page(page);
      this.check(p.width, p.height);
      const picture = { width: p.width, height: p.height, data: p.data, alpha: !!p.hasAlpha, grey: false };
      return this.upright ? turn(picture, p.orientation ?? 1) : picture;
    }
    const meta = readMeta(b);
    if (meta.width) this.check(meta.width, meta.height!);
    let bitmap: ImageBitmap;
    if (page > 0) bitmap = await animation(b, meta.format, async (d) => { const { image } = await d.decode({ frameIndex: page }); try { return await createImageBitmap(image); } finally { image.close(); } });
    else {
      // The browser always follows the turn and the colour profile stored in a JPEG, so they are removed when they must not count.
      const data = meta.format === 'jpeg' && (this.options.ignoreIcc || (!this.upright && meta.orientation !== 1)) ? plainJpeg(b) : b;
      bitmap = await createImageBitmap(new Blob([data as Uint8Array<ArrayBuffer>], { type: `image/${meta.format}` }));
    }
    return { width: bitmap.width, height: bitmap.height, alpha: meta.hasAlpha ?? true, grey: meta.space === 'b-w', drawable: bitmap };
  }
  private async run(): Promise<Picture> { return this.steps.reduce((p, step) => step(p), await this.load()); }
  private step(s: Step): this { this.steps.push(s); return this; }

  clone(): Sharp {
    const copy = new Sharp(this.input, this.options);
    return Object.assign(copy, { steps: [...this.steps], upright: this.upright, output: this.output, quality: this.quality, density: this.density, loaded: this.loaded });
  }
  async stats(): Promise<{ isOpaque: boolean }> {
    const p = await this.run();
    if (p.alpha) { const d = pixels(p); for (let i = 3; i < d.length; i += 4) if (d[i] !== 255) return { isOpaque: false }; }
    return { isOpaque: true };
  }
  /** Follows the turn stored in the file. */
  rotate(): this { this.upright = true; return this; }
  resize(a?: number | null | Resize, b?: number | null, more: Resize = {}): this {
    const o: Resize = typeof a === 'object' && a ? a : { ...more, width: a, height: b };
    return this.step((p) => {
      const fit = o.width && o.height ? (o.fit ?? 'cover') : 'inside', sx = (o.width || Infinity) / p.width, sy = (o.height || Infinity) / p.height;
      let kx = fit === 'fill' ? sx : fit === 'cover' ? Math.max(sx, sy) : Math.min(sx, sy), ky = fit === 'fill' ? sy : kx;
      if (!Number.isFinite(kx)) return p;
      if (o.withoutEnlargement) { kx = Math.min(1, kx); ky = Math.min(1, ky); }
      const w = Math.max(1, Math.round(p.width * kx)), h = Math.max(1, Math.round(p.height * ky));
      const [width, height] = fit === 'cover' || fit === 'contain' ? [o.width!, o.height!] : [w, h];
      if (width === p.width && height === p.height && w === width && h === height) return p;
      return draw(p, width, height, (c, d) => { if (o.kernel === 'nearest') c.imageSmoothingEnabled = false; c.drawImage(d, Math.round((width - w) / 2), Math.round((height - h) / 2), w, h); }, fit === 'contain' ? (o.background ?? '#000') : undefined);
    });
  }
  extract({ left, top, width, height }: { left: number; top: number; width: number; height: number }): this { return this.step((p) => draw(p, width, height, (c, d) => c.drawImage(d, -left, -top))); }
  toColourspace(space: string): this { return this.step((p) => (p.grey === (space === 'b-w') ? p : { ...p, grey: space === 'b-w' })); }
  flatten({ background = '#000' }: { background?: string } = {}): this { return this.step((p) => (p.alpha ? draw(p, p.width, p.height, (c, d) => c.drawImage(d, 0, 0), background) : p)); }
  ensureAlpha(): this { return this.step((p) => ({ ...p, alpha: true })); }
  removeAlpha(): this {
    return this.step((p) => {
      if (!p.alpha) return p;
      const data = pixels(p);
      let clear = false;
      for (let i = 3; i < data.length && !clear; i += 4) clear = data[i] !== 255;
      if (!clear) return { ...p, alpha: false };
      const solid = data.slice();
      for (let i = 3; i < solid.length; i += 4) solid[i] = 255;
      return { ...p, alpha: false, data: solid, drawable: undefined };
    });
  }

  withMetadata({ density }: { density?: number } = {}): this { this.density = density; return this; }
  raw(): this { this.output = { kind: 'raw' }; return this; }
  png(_options?: object): this { this.output = { kind: 'png' }; return this; }
  webp({ quality = 80 }: { quality?: number; effort?: number } = {}): this { this.output = { kind: 'webp' }; this.quality = quality; return this; }
  jpeg({ quality = 80, mozjpeg: moz = false, chromaSubsampling }: { quality?: number; mozjpeg?: boolean; chromaSubsampling?: string } = {}): this { this.output = { kind: 'jpeg', moz, fine: chromaSubsampling === '4:4:4' }; this.quality = quality; return this; }
  tiff(_options?: object): this { this.output = { kind: 'tiff' }; return this; }

  private async encode(): Promise<{ data: Uint8Array; info: { width: number; height: number; channels: number } }> {
    const output = this.output ?? { kind: ((await this.metadata()).format ?? 'png') as 'png' };
    if (Array.isArray(this.input)) {
      const pages: Pixels[] = [];
      for (const frame of this.input) { const p = await new Sharp(frame).run(); pages.push({ width: p.width, height: p.height, data: pixels(p) }); }
      return { data: writeTiff(pages, this.density), info: { width: pages[0].width, height: pages[0].height, channels: 3 } };
    }
    let p = await this.run();
    const { width, height } = p, info = { width, height, channels: p.grey ? 1 : p.alpha ? 4 : 3 };
    if (output.kind === 'raw') {
      const all = pixels(p);
      if (info.channels === 4) return { data: all, info };
      const n = info.channels, out = new Uint8Array(width * height * n);
      for (let i = 0, o = 0; o < out.length; i += 4, o += n) for (let c = 0; c < n; c++) out[o + c] = all[i + c];
      return { data: out, info };
    }
    if (output.kind === 'tiff') return { data: writeTiff([{ width, height, data: pixels(p) }], this.density), info: { ...info, channels: 3 } };
    let data: Uint8Array;
    // MozJPEG makes smaller files but needs seconds for a full-size photo, so those go to the browser's encoder. That one cannot write greyscale.
    if (output.kind === 'jpeg' && (p.grey || output.fine || (output.moz && width * height <= 4_000_000))) data = await mozjpeg(p, this.quality, output.fine);
    else {
      if (output.kind === 'jpeg' || !p.alpha) p = draw({ ...p, alpha: false }, width, height, (c, d) => c.drawImage(d, 0, 0), '#000');
      const d = drawable(p), canvas = d instanceof OffscreenCanvas ? d : (draw(p, width, height, (c) => c.drawImage(d, 0, 0)).drawable as OffscreenCanvas);
      const blob = await canvas.convertToBlob({ type: `image/${output.kind}`, quality: this.quality / 100 });
      // Without an encoder, a browser quietly answers with a PNG.
      if (blob.type !== `image/${output.kind}`) throw new Error(`This device cannot write ${output.kind} pictures`);
      data = new Uint8Array(await blob.arrayBuffer());
    }
    if (output.kind === 'jpeg' && info.channels === 4) info.channels = 3;
    return { data: this.density ? withDensity(data, Math.round(this.density)) : data, info };
  }
  toBuffer(): Promise<Buffer>;
  toBuffer(o: { resolveWithObject: true }): Promise<{ data: Buffer; info: { width: number; height: number; channels: number } }>;
  async toBuffer(o?: { resolveWithObject?: boolean }): Promise<unknown> {
    const { data, info } = await this.encode(), buffer = Buffer.from(data.buffer, data.byteOffset, data.byteLength);
    return o?.resolveWithObject ? { data: buffer, info } : buffer;
  }
  async toFile(file: string): Promise<void> { await promises.writeFile(file, (await this.encode()).data); }
}

const sharp = Object.assign((input: Input, options?: Options) => new Sharp(input, options), { cache: () => {}, concurrency: () => {} });
export default sharp;
