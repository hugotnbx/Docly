import { mkdirSync, mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import sharp from 'sharp';
import { afterAll, expect } from 'vitest';
import { PDFDocument, StandardFonts, rgb } from '@cantoo/pdf-lib';
import type { InputFile, JobRequest, JobResult, OperationId, OperationOptions } from '../shared/contracts';
import { configure } from '../electron/engine/core/config';
import { DoclyError } from '../electron/engine/core/errors';
import { runJob } from '../electron/engine/runner';
import { pdfium } from '../electron/engine/tools/pdfium';

export const root = path.resolve(import.meta.dirname, '..');
export const fixture = (name: string) => path.join(root, 'tests/fixtures', name);

/** Every test file gets its own folders inside the project, removed afterwards. */
export function workspace() {
  const base = path.join(root, 'tests/.tmp');
  mkdirSync(base, { recursive: true });
  const dir = mkdtempSync(path.join(base, 'run-'));
  const temp = path.join(dir, 'engine-temp');
  const out = path.join(dir, 'out');
  mkdirSync(temp); mkdirSync(out);
  configure({ vendorDir: path.join(root, 'vendor'), wasmDir: path.join(root, 'node_modules/@embedpdf/pdfium/dist'), fontsDir: path.join(root, 'resources/fonts'), tempDir: temp });
  afterAll(() => rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }));
  return { dir, temp, out, leftovers: () => readdirSync(temp).filter((f) => f !== 'office-profile') };
}

export const COLORS = [[0.9, 0.1, 0.1], [0.1, 0.7, 0.2], [0.1, 0.2, 0.9], [0.9, 0.8, 0.1]];
/** Pages carry the text "LABEL-n" and a coloured block in the top-left corner. */
export async function makePdf(file: string, label: string, pages: number, size: [number, number] = [400, 600]): Promise<string> {
  const doc = await PDFDocument.create();
  doc.setTitle(`Title ${label}`);
  const font = await doc.embedFont(StandardFonts.Helvetica);
  for (let i = 0; i < pages; i++) {
    const page = doc.addPage(size);
    const [r, g, b] = COLORS[i % 4];
    page.drawRectangle({ x: 0, y: size[1] - 100, width: 100, height: 100, color: rgb(r, g, b) });
    page.drawText(`${label}-${i + 1}`, { x: 120, y: size[1] / 2, size: 24, font });
  }
  await writeFile(file, await doc.save());
  return file;
}

export function run<K extends OperationId>(operation: K, inputs: (string | InputFile)[], options: OperationOptions[K], outputDir: string, extra: Partial<JobRequest> = {}, signal = new AbortController().signal, progress: (f: number, m: string) => void = () => {}): Promise<JobResult> {
  return runJob({ operation, inputs: inputs.map((i) => (typeof i === 'string' ? { path: i } : i)), options, outputDir, ...extra } as JobRequest, signal, progress);
}

export async function inspect(file: string, password?: string) {
  const doc = (await pdfium()).open(file, password);
  try {
    return Array.from({ length: doc.pageCount }, (_, i) => ({ text: doc.text(i).trim(), rotation: doc.rotation(i), ...doc.pageSize(i) }));
  } finally { doc.close(); }
}
export const texts = async (file: string, password?: string) => (await inspect(file, password)).map((p) => p.text);

/** Colour of the rendered page at a relative position (0-1 from the top-left). */
export async function pixel(file: string, page: number, x: number, y: number): Promise<[number, number, number]> {
  const doc = (await pdfium()).open(file);
  try {
    const size = doc.pageSize(page);
    const r = doc.render(page, size.width, size.height);
    const i = (Math.min(r.height - 1, Math.floor(y * r.height)) * r.width + Math.min(r.width - 1, Math.floor(x * r.width))) * 4;
    return [r.data[i], r.data[i + 1], r.data[i + 2]];
  } finally { doc.close(); }
}
export async function imagePixel(file: string, x: number, y: number, page = 0): Promise<[number, number, number]> {
  const { data, info } = await sharp(file, { page }).removeAlpha().toColourspace('srgb').raw().toBuffer({ resolveWithObject: true });
  const i = (Math.floor(y * info.height) * info.width + Math.floor(x * info.width)) * info.channels;
  return [data[i], data[i + 1], data[i + 2]];
}
export function expectColor(actual: number[], expected: number[], tolerance = 40) {
  const off = actual.map((v, i) => Math.abs(v - expected[i]));
  expect(Math.max(...off), `got rgb(${actual}), expected about rgb(${expected})`).toBeLessThanOrEqual(tolerance);
}
export async function expectError(promise: Promise<unknown>, code: string): Promise<DoclyError> {
  const error = await promise.then(() => { throw new Error(`expected failure "${code}" but it succeeded`); }, (e) => e);
  expect(error, String(error?.stack)).toBeInstanceOf(DoclyError);
  expect(error.code, error.message).toBe(code);
  return error;
}
export const read = (f: string) => readFile(f);
