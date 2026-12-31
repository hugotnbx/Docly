import { init, type WrappedPdfiumModule } from '@embedpdf/pdfium';
import { closeSync, fstatSync, openSync, readSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { config } from '../core/config';
import { DoclyError } from '../core/errors';

let instance: Promise<Pdfium> | undefined;
export const pdfium = () => (instance ??= Pdfium.create().catch((e) => { instance = undefined; throw e; }));

/** One character with its position in page space (points, origin top-left, as displayed). */
export interface Char {
  text: string;
  x: number; y: number; w: number; h: number;
  baseline: number;
  size: number;
  font: string;
  bold: boolean;
  italic: boolean;
  color: string;
  generated: boolean;
}
/** `margin`: the visible page is larger than the trim box, as in files made for a print shop. */
export interface TrimArea { x: number; y: number; width: number; height: number; margin: boolean }
export interface RawImage { data: Buffer; width: number; height: number; channels: 4 }
export interface PageImage { x: number; y: number; w: number; h: number; pixelWidth: number; pixelHeight: number; bitmap?: RawImage }
export interface Rule { x1: number; y1: number; x2: number; y2: number }

const ERR_PASSWORD = 4;
const RENDER_FLAGS = 0x01 /* annotations */ | 0x10 /* BGR to RGB order */;

export class Pdfium {
  private constructor(readonly lib: WrappedPdfiumModule) {}

  static async create(): Promise<Pdfium> {
    const wasm = await readFile(path.join(config().wasmDir, 'pdfium.wasm'));
    const lib = await init({ wasmBinary: wasm.buffer.slice(wasm.byteOffset, wasm.byteOffset + wasm.byteLength) as ArrayBuffer });
    lib.PDFiumExt_Init();
    return new Pdfium(lib);
  }

  malloc(bytes: number): number {
    const p = (this.lib.pdfium.wasmExports as unknown as { malloc(n: number): number }).malloc(bytes);
    if (!p) throw new DoclyError('too-large', 'There is not enough memory for this page.', 'Try a lower resolution.');
    return p;
  }
  free(p: number): void { (this.lib.pdfium.wasmExports as unknown as { free(n: number): void }).free(p); }
  get heap(): Uint8Array { return (this.lib.pdfium as unknown as { HEAPU8: Uint8Array }).HEAPU8; }
  f32(p: number): number { return this.lib.pdfium.getValue(p, 'float'); }
  f64(p: number): number { return this.lib.pdfium.getValue(p, 'double'); }
  i32(p: number): number { return this.lib.pdfium.getValue(p, 'i32'); }

  /** Opens a PDF by reading blocks on demand, so file size does not affect memory use. */
  open(file: string, password = ''): PdfDoc {
    const fd = openSync(file, 'r');
    let struct = 0;
    let fn = 0;
    const release = () => {
      closeSync(fd);
      if (fn) this.lib.pdfium.removeFunction(fn);
      if (struct) this.free(struct);
    };
    try {
      const size = fstatSync(fd).size;
      if (size === 0) throw new DoclyError('empty', 'This file is empty.');
      if (size > 0x7fffffff) throw new DoclyError('too-large', 'PDF files over 2 GB are not supported.');
      fn = this.lib.pdfium.addFunction((_param: number, position: number, buffer: number, length: number) => {
        try {
          let done = 0;
          while (done < length) {
            const n = readSync(fd, this.heap, buffer + done, length - done, (position >>> 0) + done);
            if (n <= 0) return 0;
            done += n;
          }
          return 1;
        } catch { return 0; }
      }, 'iiiii');
      struct = this.malloc(12);
      this.lib.pdfium.setValue(struct, size, 'i32');
      this.lib.pdfium.setValue(struct + 4, fn, 'i32');
      this.lib.pdfium.setValue(struct + 8, 0, 'i32');
      const handle = this.lib.FPDF_LoadCustomDocument(struct, password);
      if (!handle) {
        if (this.lib.FPDF_GetLastError() === ERR_PASSWORD) {
          throw password
            ? new DoclyError('password-wrong', 'The password is not correct.')
            : new DoclyError('password-required', 'This PDF is protected by a password.', 'Enter its password to continue.');
        }
        throw new DoclyError('corrupted', 'This PDF is damaged and could not be read.', 'Try opening it in another app and saving a new copy.');
      }
      const count = this.lib.FPDF_GetPageCount(handle);
      if (count < 1) {
        this.lib.FPDF_CloseDocument(handle);
        throw new DoclyError('corrupted', 'This PDF has no readable pages.');
      }
      return new PdfDoc(this, handle, count, release);
    } catch (e) {
      release();
      throw e;
    }
  }
}

export class PdfDoc {
  private closed = false;
  constructor(private readonly p: Pdfium, private readonly handle: number, readonly pageCount: number, private readonly release: () => void) {}

  close(): void {
    if (this.closed) return;
    this.closed = true;
    this.p.lib.FPDF_CloseDocument(this.handle);
    this.release();
  }

  /** Size in points as displayed, including page rotation. */
  pageSize(index: number): { width: number; height: number } {
    const buf = this.p.malloc(8);
    try {
      if (!this.p.lib.FPDF_GetPageSizeByIndexF(this.handle, index, buf)) return { width: 595, height: 842 };
      return { width: this.p.f32(buf), height: this.p.f32(buf + 4) };
    } finally { this.p.free(buf); }
  }

  isEncrypted(): boolean { return this.p.lib.FPDF_GetSecurityHandlerRevision(this.handle) >= 0; }
  /** False when the author does not permit copying text. */
  canCopy(): boolean { return !this.isEncrypted() || (this.p.lib.FPDF_GetDocPermissions(this.handle) & 0x10) !== 0; }
  signatureCount(): number { return Math.max(0, this.p.lib.FPDF_GetSignatureCount(this.handle)); }

  version(): string {
    const buf = this.p.malloc(4);
    try {
      return this.p.lib.FPDF_GetFileVersion(this.handle, buf) ? (this.p.i32(buf) / 10).toFixed(1) : '';
    } finally { this.p.free(buf); }
  }

  meta(tag: string): string {
    const bytes = this.p.lib.FPDF_GetMetaText(this.handle, tag, 0, 0);
    if (bytes <= 2) return '';
    const buf = this.p.malloc(bytes);
    try {
      this.p.lib.FPDF_GetMetaText(this.handle, tag, buf, bytes);
      return Buffer.from(this.p.heap.subarray(buf, buf + bytes - 2)).toString('utf16le');
    } finally { this.p.free(buf); }
  }

  private withPage<T>(index: number, use: (page: number) => T): T {
    const page = this.p.lib.FPDF_LoadPage(this.handle, index);
    if (!page) throw new DoclyError('corrupted', `Page ${index + 1} is damaged and could not be read.`);
    try { return use(page); } finally { this.p.lib.FPDF_ClosePage(page); }
  }

  rotation(index: number): number { return this.withPage(index, (page) => this.p.lib.FPDFPage_GetRotation(page) * 90); }

  /** The trim box as displayed, measured from the top left of the visible page. qpdf aligns overlays to it. */
  trimArea(index: number): TrimArea {
    return this.withPage(index, (page) => {
      const b = this.p.malloc(16);
      try {
        const { lib } = this.p;
        const ok = lib.FPDFPage_GetTrimBox(page, b, b + 4, b + 8, b + 12) || lib.FPDFPage_GetCropBox(page, b, b + 4, b + 8, b + 12)
          || lib.FPDFPage_GetMediaBox(page, b, b + 4, b + 8, b + 12);
        const w = Math.abs(this.p.f32(b + 8) - this.p.f32(b));
        const h = Math.abs(this.p.f32(b + 12) - this.p.f32(b + 4));
        const whole = this.pageSize(index);
        if (!ok || w < 1 || h < 1) return { ...whole, x: 0, y: 0, margin: false };
        const map = this.mapper(index, page);
        const corners = [map(this.p.f32(b), this.p.f32(b + 4)), map(this.p.f32(b + 8), this.p.f32(b + 12))];
        const [x, y] = [Math.min(corners[0][0], corners[1][0]), Math.min(corners[0][1], corners[1][1])];
        const [width, height] = lib.FPDFPage_GetRotation(page) % 2 ? [h, w] : [w, h];
        return { x, y, width, height, margin: width < whole.width - 1 || height < whole.height - 1 };
      } finally { this.p.free(b); }
    });
  }

  render(index: number, width: number, height: number, background = 0xffffffff): RawImage {
    width = Math.max(1, Math.round(width));
    height = Math.max(1, Math.round(height));
    if (width * height > 250_000_000) throw new DoclyError('too-large', `Page ${index + 1} would be too large at this resolution.`, 'Choose a lower DPI.');
    return this.withPage(index, (page) => {
      const { lib } = this.p;
      const stride = width * 4;
      const buf = this.p.malloc(stride * height);
      let bitmap = 0;
      try {
        bitmap = lib.FPDFBitmap_CreateEx(width, height, 4 /* BGRA */, buf, stride);
        lib.FPDFBitmap_FillRect(bitmap, 0, 0, width, height, background);
        lib.FPDF_RenderPageBitmap(bitmap, page, 0, 0, width, height, 0, RENDER_FLAGS);
        return { data: Buffer.from(this.p.heap.subarray(buf, buf + stride * height)), width, height, channels: 4 as const };
      } finally {
        if (bitmap) lib.FPDFBitmap_Destroy(bitmap);
        this.p.free(buf);
      }
    });
  }

  private withText<T>(index: number, use: (text: number, page: number) => T): T {
    return this.withPage(index, (page) => {
      const text = this.p.lib.FPDFText_LoadPage(page);
      if (!text) throw new DoclyError('corrupted', `The text on page ${index + 1} could not be read.`);
      try { return use(text, page); } finally { this.p.lib.FPDFText_ClosePage(text); }
    });
  }

  text(index: number): string {
    return this.withText(index, (tp) => {
      const n = this.p.lib.FPDFText_CountChars(tp);
      if (n <= 0) return '';
      const buf = this.p.malloc((n + 1) * 2);
      try {
        const written = this.p.lib.FPDFText_GetText(tp, 0, n, buf);
        return Buffer.from(this.p.heap.subarray(buf, buf + Math.max(0, written - 1) * 2)).toString('utf16le')
          .replace(/\u0002|\ufffe/g, '-').replace(/\r\n?/g, '\n');
      } finally { this.p.free(buf); }
    });
  }

  /** Maps raw page coordinates to displayed ones (top-left origin, rotation applied). */
  private mapper(index: number, page: number): (x: number, y: number) => [number, number] {
    const { lib } = this.p;
    const { width, height } = this.pageSize(index);
    const out = this.p.malloc(8);
    const K = 100;
    const at = (x: number, y: number): [number, number] => {
      lib.FPDF_PageToDevice(page, 0, 0, Math.round(width * K), Math.round(height * K), 0, x, y, out, out + 4);
      return [this.p.i32(out) / K, this.p.i32(out + 4) / K];
    };
    const [ox, oy] = at(0, 0);
    const [ax, ay] = at(1000, 0);
    const [bx, by] = at(0, 1000);
    this.p.free(out);
    return (x, y) => [ox + ((ax - ox) * x + (bx - ox) * y) / 1000, oy + ((ay - oy) * x + (by - oy) * y) / 1000];
  }

  chars(index: number): Char[] {
    return this.withText(index, (tp, page) => {
      const { lib } = this.p;
      const map = this.mapper(index, page);
      const n = lib.FPDFText_CountChars(tp);
      const b = this.p.malloc(64 + 256);
      const nameBuf = b + 64;
      const result: Char[] = [];
      try {
        for (let i = 0; i < n; i++) {
          const code = lib.FPDFText_GetUnicode(tp, i);
          if (!code || code === 0xfffe || code === 0x02 || code === 0xffff) {
            if (code === 0x02 || code === 0xfffe) { const last = result.at(-1); if (last && last.text !== '-') last.text += '\u00ad'; }
            continue;
          }
          if (code >= 0xdc00 && code <= 0xdfff && result.length) { result.at(-1)!.text += String.fromCharCode(code); continue; }
          const text = code > 0xffff ? String.fromCodePoint(code) : String.fromCharCode(code);
          const generated = lib.FPDFText_IsGenerated(tp, i) === 1;
          if (text === '\r' || text === '\n') continue;
          lib.FPDFText_GetLooseCharBox(tp, i, b); // left, top, right, bottom as floats
          const [x1, y1] = map(this.p.f32(b), this.p.f32(b + 4));
          const [x2, y2] = map(this.p.f32(b + 8), this.p.f32(b + 12));
          lib.FPDFText_GetCharOrigin(tp, i, b + 16, b + 24);
          const [, baseline] = map(this.p.f64(b + 16), this.p.f64(b + 24));
          const len = lib.FPDFText_GetFontInfo(tp, i, nameBuf, 255, b + 32);
          const font = len > 1 ? Buffer.from(this.p.heap.subarray(nameBuf, nameBuf + Math.min(len, 255) - 1)).toString('utf8') : '';
          const flags = this.p.i32(b + 32);
          const weight = lib.FPDFText_GetFontWeight(tp, i);
          let color = '000000';
          if (lib.FPDFText_GetFillColor(tp, i, b + 36, b + 40, b + 44, b + 48)) {
            color = [36, 40, 44].map((o) => (this.p.i32(b + o) & 255).toString(16).padStart(2, '0')).join('');
          }
          const h = Math.abs(y2 - y1);
          result.push({
            text, generated, baseline, font, color,
            x: Math.min(x1, x2), y: Math.min(y1, y2), w: Math.abs(x2 - x1), h,
            // Font size can be 1 with a scaling matrix; the box height is a reliable floor.
            size: lib.FPDFText_GetFontSize(tp, i) > 2 ? lib.FPDFText_GetFontSize(tp, i) : h / 1.15,
            bold: weight >= 600 || /bold|black|heavy|semibold|demi/i.test(font) || (flags & (1 << 18)) !== 0,
            italic: /italic|oblique/i.test(font) || (flags & (1 << 6)) !== 0,
          });
        }
      } finally { this.p.free(b); }
      return result;
    });
  }

  /** Walks page objects, including those nested in form XObjects. */
  private eachObject(page: number, use: (obj: number, type: number, m: number[]) => void): void {
    const { lib } = this.p;
    const buf = this.p.malloc(24);
    const visit = (obj: number, m: number[], depth: number) => {
      const type = lib.FPDFPageObj_GetType(obj);
      if (type !== 5) return use(obj, type, m);
      if (depth > 8) return;
      let next = m;
      if (lib.FPDFPageObj_GetMatrix(obj, buf)) next = multiply([0, 4, 8, 12, 16, 20].map((o) => this.p.f32(buf + o)), m);
      const n = lib.FPDFFormObj_CountObjects(obj);
      for (let i = 0; i < n; i++) visit(lib.FPDFFormObj_GetObject(obj, i), next, depth + 1);
    };
    try {
      const n = lib.FPDFPage_CountObjects(page);
      for (let i = 0; i < n; i++) visit(lib.FPDFPage_GetObject(page, i), [1, 0, 0, 1, 0, 0], 0);
    } finally { this.p.free(buf); }
  }

  images(index: number, withBitmaps = false): PageImage[] {
    return this.withPage(index, (page) => {
      const { lib } = this.p;
      const map = this.mapper(index, page);
      const b = this.p.malloc(24);
      const found: PageImage[] = [];
      try {
        this.eachObject(page, (obj, type, form) => {
          if (type !== 3) return;
          if (!lib.FPDFPageObj_GetMatrix(obj, b)) return;
          const m = multiply([0, 4, 8, 12, 16, 20].map((o) => this.p.f32(b + o)), form);
          const corners = [[0, 0], [1, 0], [0, 1], [1, 1]].map(([u, v]) => map(m[0] * u + m[2] * v + m[4], m[1] * u + m[3] * v + m[5]));
          const xs = corners.map((c) => c[0]);
          const ys = corners.map((c) => c[1]);
          lib.FPDFImageObj_GetImagePixelSize(obj, b, b + 4);
          const image: PageImage = {
            x: Math.min(...xs), y: Math.min(...ys), w: Math.max(...xs) - Math.min(...xs), h: Math.max(...ys) - Math.min(...ys),
            pixelWidth: this.p.i32(b), pixelHeight: this.p.i32(b + 4),
          };
          if (withBitmaps && image.w >= 8 && image.h >= 8) image.bitmap = this.imageBitmap(page, obj);
          found.push(image);
        });
      } finally { this.p.free(b); }
      return found;
    });
  }

  private imageBitmap(page: number, obj: number): RawImage | undefined {
    const { lib } = this.p;
    // The rendered bitmap has soft masks applied but is sized in points; fall back to raw pixels when it is much smaller.
    const bmp = lib.FPDFImageObj_GetBitmap(obj) || lib.FPDFImageObj_GetRenderedBitmap(this.handle, page, obj);
    if (!bmp) return undefined;
    try {
      const width = lib.FPDFBitmap_GetWidth(bmp);
      const height = lib.FPDFBitmap_GetHeight(bmp);
      const stride = lib.FPDFBitmap_GetStride(bmp);
      const format = lib.FPDFBitmap_GetFormat(bmp);
      const src = lib.FPDFBitmap_GetBuffer(bmp);
      const bpp = format === 1 ? 1 : format === 2 ? 3 : 4;
      const data = Buffer.alloc(width * height * 4);
      const heap = this.p.heap;
      for (let y = 0; y < height; y++) {
        for (let x = 0; x < width; x++) {
          const s = src + y * stride + x * bpp;
          const d = (y * width + x) * 4;
          if (bpp === 1) { data[d] = data[d + 1] = data[d + 2] = heap[s]; data[d + 3] = 255; }
          else { data[d] = heap[s + 2]; data[d + 1] = heap[s + 1]; data[d + 2] = heap[s]; data[d + 3] = format === 4 ? heap[s + 3] : 255; }
        }
      }
      return { data, width, height, channels: 4 };
    } finally { lib.FPDFBitmap_Destroy(bmp); }
  }

  /** Straight horizontal and vertical lines, used to recognise table grids. */
  rules(index: number): Rule[] {
    return this.withPage(index, (page) => {
      const { lib } = this.p;
      const map = this.mapper(index, page);
      const b = this.p.malloc(24);
      const rules: Rule[] = [];
      const add = (x1: number, y1: number, x2: number, y2: number) => {
        if (Math.abs(y1 - y2) < 1.5 && Math.abs(x1 - x2) > 6) rules.push({ x1: Math.min(x1, x2), x2: Math.max(x1, x2), y1: (y1 + y2) / 2, y2: (y1 + y2) / 2 });
        else if (Math.abs(x1 - x2) < 1.5 && Math.abs(y1 - y2) > 6) rules.push({ x1: (x1 + x2) / 2, x2: (x1 + x2) / 2, y1: Math.min(y1, y2), y2: Math.max(y1, y2) });
      };
      try {
        this.eachObject(page, (obj, type, form) => {
          if (type !== 2 || rules.length > 5000) return;
          lib.FPDFPath_GetDrawMode(obj, b, b + 4);
          const stroked = this.p.i32(b + 4) !== 0;
          if (!stroked && !this.p.i32(b)) return;
          const m = lib.FPDFPageObj_GetMatrix(obj, b) ? multiply([0, 4, 8, 12, 16, 20].map((o) => this.p.f32(b + o)), form) : form;
          const n = lib.FPDFPath_CountSegments(obj);
          if (n > 200) return;
          const pts: [number, number, number][] = [];
          for (let i = 0; i < n; i++) {
            const seg = lib.FPDFPath_GetPathSegment(obj, i);
            const t = lib.FPDFPathSegment_GetType(seg);
            if (t === 1) return; // curves
            lib.FPDFPathSegment_GetPoint(seg, b, b + 4);
            const x = this.p.f32(b), y = this.p.f32(b + 4);
            const [px, py] = map(m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]);
            pts.push([px, py, t]);
            if (lib.FPDFPathSegment_GetClose(seg)) {
              const start = pts.findLast((p) => p[2] === 2);
              if (start) pts.push([start[0], start[1], 0]);
            }
          }
          if (stroked) {
            for (let i = 1; i < pts.length; i++) if (pts[i][2] !== 2) add(pts[i - 1][0], pts[i - 1][1], pts[i][0], pts[i][1]);
          } else if (pts.length >= 4) {
            // Many producers draw table borders as thin filled rectangles.
            const xs = pts.map((p) => p[0]), ys = pts.map((p) => p[1]);
            const [l, r, t, bt] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
            if (bt - t < 2.5) add(l, (t + bt) / 2, r, (t + bt) / 2);
            else if (r - l < 2.5) add((l + r) / 2, t, (l + r) / 2, bt);
          }
        });
      } finally { this.p.free(b); }
      return rules;
    });
  }
}

function multiply(a: number[], b: number[]): number[] {
  return [
    a[0] * b[0] + a[1] * b[2], a[0] * b[1] + a[1] * b[3],
    a[2] * b[0] + a[3] * b[2], a[2] * b[1] + a[3] * b[3],
    a[4] * b[0] + a[5] * b[2] + b[4], a[4] * b[1] + a[5] * b[3] + b[5],
  ];
}
