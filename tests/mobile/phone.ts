import { createServer } from 'node:http';
import { appendFileSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import type { AddressInfo } from 'node:net';
import path from 'node:path';
import type { CDPSession } from '@playwright/test';
import { browser, root } from './browser';

const TYPES: Record<string, string> = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.wasm': 'application/wasm', '.png': 'image/png', '.ttf': 'font/ttf', '.txt': 'text/plain', '.ico': 'image/x-icon' };
const app = path.join(root, 'dist/mobile');
type Finger = [x: number, y: number];

/** The built Android pages on a screen the size of a phone. This file plays the part of the Java side: it serves the same addresses and keeps the files that Docly saves. */
export async function phone() {
  const b = await browser(), downloads = path.join(b.dir, 'Download/Docly'), calls: string[] = [], errors: string[] = [];
  mkdirSync(downloads, { recursive: true });
  const csp = readFileSync(path.join(app, 'csp.txt'), 'utf8'), waiting: { id: string; name: string; file: string }[] = [], given = new Map<string, string>(), open = new Map<string, string>();
  let next = 1, full = false;
  const inside = (folder: string, name = '') => path.join(downloads, folder, name), address = (file: string) => `content://test/${path.relative(downloads, file).replaceAll('\\', '/')}`, fileOf = (a: string) => path.join(downloads, a.slice('content://test/'.length));
  const native: Record<string, (...a: never[]) => unknown> = {
    version: () => '9.9.9',
    freeName: (folder: string, name: string, isFolder: boolean) => { const ext = isFolder ? '' : path.extname(name), base = name.slice(0, name.length - ext.length); let n = name; for (let i = 2; existsSync(inside(folder, n)); i++) n = `${base} (${i})${ext}`; return n; },
    begin: (folder: string, name: string) => { mkdirSync(inside(folder), { recursive: true }); const id = String(next++); open.set(id, inside(folder, name)); writeFileSync(inside(folder, name), ''); return id; },
    write: (id: string, data: string) => { if (full) return '!ENOSPC (No space left on device)'; appendFileSync(open.get(id)!, Buffer.from(data, 'base64')); return ''; },
    finish: (id: string) => { const f = open.get(id)!; open.delete(id); return address(f); },
    discard: (x: string) => rmSync(open.get(x) ?? fileOf(x), { force: true }),
    exists: (a: string) => existsSync(fileOf(a)),
    open: (a: string) => { calls.push(`open ${a}`); return true; }, openFolder: (f: string) => { calls.push(`folder ${f}`); return true; }, share: (l: string) => { calls.push(`share ${l}`); return true; },
    dark: (on: boolean) => void calls.push(`dark ${on}`), busy: (on: boolean) => void calls.push(`busy ${on}`),
    received: () => JSON.stringify(waiting.splice(0).map(({ id, name, file }) => { given.set(id, file); return { id, name }; })),
    log: (t: string) => void calls.push(`log ${t}`),
  };
  const server = createServer((q, r) => {
    const url = new URL(q.url!, 'http://localhost'), p = decodeURIComponent(url.pathname);
    const send = (file: string, type = TYPES[path.extname(file)] ?? 'application/octet-stream') => { if (!existsSync(file)) { r.writeHead(404).end(); return; } r.writeHead(200, { 'content-type': type, 'content-security-policy': csp, 'cache-control': 'no-store' }).end(readFileSync(file)); };
    if (p.startsWith('/native/')) { const parts: Buffer[] = []; q.on('data', (d: Buffer) => parts.push(d)); q.on('end', () => { r.end(JSON.stringify(native[p.slice(8)](...(JSON.parse(Buffer.concat(parts).toString()) as never[])) ?? null)); }); return; }
    if (p.startsWith('/saved/')) return send(fileOf(p.slice(7)));
    if (p.startsWith('/received/')) return send(given.get(p.slice(10)) ?? '');
    send(path.join(app, p === '/' ? 'index.html' : p));
  });
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
  const { page } = b, origin = `http://localhost:${(server.address() as AddressInfo).port}/`;
  page.on('pageerror', (e) => errors.push(String(e))); page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  // The calls into Java wait for their answer, so these have to wait too.
  await page.addInitScript((names) => {
    Object.assign(window, { DoclyNative: Object.fromEntries(names.map((n) => [n, (...a: unknown[]) => { const x = new XMLHttpRequest(); x.open('POST', `/native/${n}`, false); x.send(JSON.stringify(a)); return JSON.parse(x.responseText) as unknown; }])) });
  }, Object.keys(native));
  const cdp: CDPSession = await page.context().newCDPSession(page);
  await cdp.send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 5 });
  await cdp.send('Emulation.setDeviceMetricsOverride', { width: 412, height: 860, deviceScaleFactor: 2, mobile: true });
  const touch = (type: 'touchStart' | 'touchMove' | 'touchEnd', fingers: Finger[]) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: fingers.map(([x, y], id) => ({ x, y, id })) });
  page.setDefaultTimeout(40_000);
  await page.goto(origin);
  await page.locator('h1').first().waitFor();
  return {
    page, cdp, dir: b.dir, downloads, calls, errors, touch,
    saved: () => readdirSync(downloads, { recursive: true }).map((f) => String(f).replaceAll('\\', '/')).sort(),
    fill: (on: boolean) => { full = on; },
    /** Answers the next question for files, like the file picker of the system. */
    async pick(press: () => Promise<unknown>, files: string[]) { const [c] = await Promise.all([page.waitForEvent('filechooser'), press()]); await c.setFiles(files); },
    async hand(files: string[]) { for (const file of files) waiting.push({ id: String(next++), name: path.basename(file), file }); await page.evaluate(() => window.doclyReceived()); },
    async drag(from: Finger, ...to: Finger[]) { await touch('touchStart', [from]); let at = from; for (const t of to) { for (let i = 1; i <= 6; i++) { await touch('touchMove', [[at[0] + ((t[0] - at[0]) * i) / 6, at[1] + ((t[1] - at[1]) * i) / 6]]); await page.waitForTimeout(16); } at = t; } await touch('touchEnd', []); },
    async tap([x, y]: Finger) { await touch('touchStart', [[x, y]]); await touch('touchEnd', []); },
    back: () => page.evaluate(() => window.doclyBack()),
    async go(route: string) { await page.evaluate((r) => { location.hash = `#${r}`; }, route); await page.waitForTimeout(200); },
    async close() { await b.close(); server.closeAllConnections(); server.close(); },
  };
}
export type Phone = Awaited<ReturnType<typeof phone>>;
