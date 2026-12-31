import path from 'node:path';
import type { Page } from '@playwright/test';
import { configure } from '../../electron/engine/core/config';
import { pdfium } from '../../electron/engine/tools/pdfium';
import { PDFDocument, StandardFonts } from '@cantoo/pdf-lib';
import { writeFile } from 'node:fs/promises';
import { root, type Harness } from './app';

configure({ vendorDir: path.join(root, 'vendor'), wasmDir: path.join(root, 'node_modules/@embedpdf/pdfium/dist'), fontsDir: path.join(root, 'resources/fonts'), tempDir: path.join(root, 'tests/.tmp') });
export async function pages(file: string, password?: string) {
  const d = (await pdfium()).open(file, password);
  try { return Array.from({ length: d.pageCount }, (_, i) => ({ text: d.text(i).trim(), rotation: d.rotation(i) })); } finally { d.close(); }
}
export async function makePdf(file: string, label: string, n: number): Promise<string> {
  const doc = await PDFDocument.create(); const font = await doc.embedFont(StandardFonts.Helvetica);
  for (let i = 0; i < n; i++) doc.addPage([300, 400]).drawText(`${label}${i + 1}`, { x: 60, y: 180, size: 70, font });
  await writeFile(file, await doc.save()); return file;
}
/** Moves inside the running app, as its own links do. (page.goto would reload it and lose its state.) */
export async function go(h: Harness, route: string): Promise<void> {
  await h.page.evaluate((r) => { location.hash = `#${r}`; }, route);
  await h.page.waitForFunction((r) => location.hash === `#${r}`, route);
  await h.page.waitForTimeout(150);
}
/** Drops real files from disk, exactly as Explorer does: the page receives File objects backed by paths. */
export async function dropFiles(page: Page, selector: string, files: string[], hover = false): Promise<void> {
  await page.evaluate(() => { document.querySelector('#test-input')?.remove(); const i = Object.assign(document.createElement('input'), { type: 'file', id: 'test-input', multiple: true }); i.style.cssText = 'position:fixed;top:-99px'; document.body.append(i); });
  await page.setInputFiles('#test-input', files);
  await page.evaluate(([sel, only]) => {
    const dt = new DataTransfer();
    for (const f of (document.querySelector('#test-input') as HTMLInputElement).files!) dt.items.add(f);
    const target = document.querySelector(sel as string)!, r = target.getBoundingClientRect();
    for (const type of only ? ['dragenter', 'dragover'] : ['dragenter', 'dragover', 'drop']) target.dispatchEvent(new DragEvent(type, { bubbles: true, cancelable: true, dataTransfer: dt, clientX: r.left + r.width / 2, clientY: r.top + r.height / 2 }));
  }, [selector, hover] as const);
}
