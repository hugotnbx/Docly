import { build, type BuildOptions } from 'esbuild';
import { mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import path from 'node:path';
import { expect, test } from '@playwright/test';
import { FONTS, SIGNATURE_FONTS } from '../../shared/annotation-shapes';
import { configure } from '../../electron/engine/core/config';
import { officeConvert } from '../../electron/engine/tools/office';
import { browser, root } from './browser';
import type { Result } from './vitest';

/**
 * Runs the desktop engine's own tests on the Android engine, in a real browser.
 * Left out: the tests of Office conversion, which Android does not have, and the network test, which starts programs.
 */
const FILES = ['unit/core', 'unit/logo', 'unit/qr', 'integration/annotate', 'integration/edit-logo', 'integration/images', 'integration/organize', 'integration/pdf-to-word', 'integration/preview', 'integration/qr-code', 'integration/signature', 'integration/tools'];
const truetype = 'vendor/libreoffice/share/fonts/truetype', at = (p: string) => path.join(root, p);
const needed = [
  'node_modules/@embedpdf/pdfium/dist/pdfium.wasm', ...readdirSync(at('tests/fixtures')).map((f) => `tests/fixtures/${f}`),
  ...new Set([...Object.values(FONTS).flatMap((f) => f.files.map((n) => (f.own ? `resources/fonts/${n}` : `${truetype}/${n}`))), ...Object.values(SIGNATURE_FONTS).map((f) => `resources/fonts/${f.file}`)]),
];

let server: http.Server, base = '', shell: Awaited<ReturnType<typeof browser>>;
const bundles = new Map<string, string>();
let engine: { engineOptions: BuildOptions; engineFiles: Record<string, string> };
async function bundle(f: string): Promise<void> {
  const { engineOptions } = engine;
  const r = await build({
    ...engineOptions, minify: false, write: false, define: { ...engineOptions.define, 'import.meta.dirname': '"/project/tests"' },
    alias: { vitest: at('tests/mobile/vitest.ts') },
    plugins: [{ name: 'test-parts', setup(b) { b.onResolve({ filter: /^\.\/process$/ }, (a) => (a.importer.includes('engine') ? { path: at('tests/mobile/process.ts') } : undefined)); b.onResolve({ filter: /^sharp$/ }, (a) => (a.importer.includes('tests') ? { path: at('tests/mobile/sharp.ts') } : undefined)); } }, ...engineOptions.plugins!],
    stdin: { resolveDir: at('tests'), loader: 'ts', contents: `
      import { mount } from '../mobile/engine/memfs';
      import { runAll } from 'vitest';
      import './${f}.test';
      (async () => {
        await Promise.all(${JSON.stringify(needed)}.map(async (p) => mount('/project/' + p, new Uint8Array(await (await fetch('/file/' + encodeURIComponent(p))).arrayBuffer()))));
        await runAll((r) => postMessage(r));
        postMessage('done');
      })().catch((e) => { postMessage({ name: 'start', error: String(e.stack), ms: 0 }); postMessage('done'); });` },
  });
  bundles.set(f, r.outputFiles![0].text);
}
test.beforeAll(async () => {
  engine = (await import('../../scripts/mobile-bundle.mjs' as string)) as typeof engine;
  server = http.createServer((q, s) => {
    const url = decodeURIComponent(q.url!), name = url.slice(1);
    const js = bundles.get(name.replace(/\.js$/, '').replace('/bundle/', ''));
    const source = engine.engineFiles[name.slice(name.lastIndexOf('/') + 1)] ?? (needed.includes(url.slice(6)) ? url.slice(6) : undefined);
    if (url === '/') return s.setHeader('content-type', 'text/html').end('<!doctype html>');
    if (js) return s.setHeader('content-type', 'text/javascript').end(js);
    if (!source) return s.writeHead(404).end();
    s.setHeader('content-type', source.endsWith('.wasm') ? 'application/wasm' : source.endsWith('.js') ? 'text/javascript' : 'application/octet-stream').end(readFileSync(at(source)));
  });
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/`;
  shell = await browser();
  await shell.page.exposeFunction('office', async (name: string, data: number[]) => {
    const dir = path.join(shell.dir, `office-${Math.random().toString(36).slice(2)}`), file = path.join(dir, name);
    mkdirSync(path.join(dir, 'temp'), { recursive: true }); writeFileSync(file, Uint8Array.from(data));
    configure({ vendorDir: at('vendor'), wasmDir: at('node_modules/@embedpdf/pdfium/dist'), fontsDir: at('resources/fonts'), tempDir: path.join(dir, 'temp') });
    const result = await officeConvert(file, 'pdf', path.join(dir, 'temp'), { signal: new AbortController().signal });
    return { name: path.basename(result), data: [...readFileSync(result)] };
  });
  await shell.page.goto(base);
});
test.afterAll(async () => { await shell?.close(); server?.close(); });

for (const f of FILES) test(f, async () => {
  await bundle(f);
  const results = await shell.page.evaluate((src) => new Promise<Result[]>((resolve) => {
    const all: Result[] = [], worker = new Worker(src);
    worker.onerror = (e) => { all.push({ name: 'worker', error: e.message, ms: 0 }); resolve(all); };
    worker.onmessage = async ({ data }) => {
      if (data === 'done') { worker.terminate(); return resolve(all); }
      if ('office' in data) {
        const done = await (window as unknown as { office(name: string, data: number[]): Promise<{ name: string; data: number[] }> }).office(data.name, [...data.data]);
        return worker.postMessage({ office: data.office, name: done.name, data: new Uint8Array(done.data) });
      }
      if (!('svg' in data)) return void all.push(data);
      const img = new Image(); img.src = URL.createObjectURL(new Blob([data.text], { type: 'image/svg+xml' })); await img.decode();
      const c = new OffscreenCanvas(img.naturalWidth, img.naturalHeight); c.getContext('2d')!.drawImage(img, 0, 0);
      worker.postMessage({ svg: data.svg, png: new Uint8Array(await (await c.convertToBlob()).arrayBuffer()) });
    };
  }), `/${f}.js`);
  const failed = results.filter((r) => r.error);
  console.log(`${f}: ${results.length - failed.length}/${results.length}, slowest ${results.reduce((a, b) => (a.ms > b.ms ? a : b)).ms} ms`);
  expect(results.length).toBeGreaterThan(0);
  expect(failed.map((r) => `${r.name}\n${r.error!.slice(0, 1500)}`).join('\n\n')).toBe('');
});
