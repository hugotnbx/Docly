import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { chromium, type Page } from '@playwright/test';

export const root = path.resolve(__dirname, '../..');
export const APP = 'io.github.hugotnbx.docly';
const own = path.join(root, '.cache/android/sdk/platform-tools/adb.exe'), ADB = existsSync(own) ? own : path.join(process.env['ANDROID_HOME'] ?? '', 'platform-tools/adb');
const run = (args: string[]) => execFileSync(ADB, args, { encoding: 'utf8', maxBuffer: 1 << 28, stdio: ['ignore', 'pipe', 'pipe'] }).trim();
/** Only ever an emulator: these tests change settings, and must not touch somebody's phone. */
const serial = /^(emulator-\d+)\s+device$/m.exec(run(['devices']))?.[1];
if (!serial) throw new Error('Start an Android emulator first.');
export const adb = (...args: string[]) => run(['-s', serial, ...args]);
export const shell = (command: string) => adb('shell', command);
export const wait = (ms: number) => new Promise((done) => setTimeout(done, ms));
export async function until<T>(what: string, look: () => T | Promise<T>, ms = 20_000): Promise<NonNullable<T>> {
  for (const end = Date.now() + ms; ; await wait(250)) { const v = await look(); if (v) return v as NonNullable<T>; if (Date.now() > end) throw new Error(`Waited in vain for: ${what}`); }
}

/** The dump fails now and then while something moves, and would leave the previous screen in the file. */
const DUMP = '/sdcard/docly-test-ui.xml', layout = () => shell(`rm -f ${DUMP}; uiautomator dump ${DUMP} >/dev/null 2>&1; cat ${DUMP} 2>/dev/null; true`);
/** Texts and places of what the system shows, for screens that are not Docly's own. */
function screen(): { text: string; x: number; y: number }[] {
  return [...layout().matchAll(/<node [^>]*>/g)].flatMap(([n]) => {
    const get = (k: string) => new RegExp(` ${k}="([^"]*)"`).exec(n)?.[1] ?? '', b = /\[(\d+),(\d+)\]\[(\d+),(\d+)\]/.exec(get('bounds'))!.slice(1).map(Number);
    return [get('text'), get('content-desc')].filter(Boolean).map((text) => ({ text, x: (b[0] + b[2]) / 2, y: (b[1] + b[3]) / 2 }));
  });
}
export async function press(text: string | RegExp, long = false): Promise<void> {
  const spot = await until(`“${text}” on the screen`, () => screen().find((n) => (typeof text === 'string' ? n.text === text : text.test(n.text))));
  shell(long ? `input swipe ${spot.x} ${spot.y} ${spot.x} ${spot.y} 900` : `input tap ${spot.x} ${spot.y}`);
}
export const top = () => /topResumedActivity=.*? (\S+\/\S+)/.exec(shell('dumpsys activity activities'))?.[1] ?? '';

/** Docly on the device, with a view into its page. Taps go through Android, not through the page. */
export class Device {
  page!: Page;
  errors: string[] = [];
  private browser?: Awaited<ReturnType<typeof chromium.connectOverCDP>>;
  private scale = 1; private left = 0; private topEdge = 0;

  async start(intent = ''): Promise<void> { shell(`am start -W ${intent} -n ${APP}/app.docly.MainActivity`); await this.connect(); }
  async connect(): Promise<void> {
    await this.close();
    await until('the page', () => { const pid = shell(`pidof ${APP}; true`); if (!pid || !shell('cat /proc/net/unix').includes(`webview_devtools_remote_${pid}`)) return false; adb('forward', 'tcp:9333', `localabstract:webview_devtools_remote_${pid}`); return true; });
    // The web view opens its door a moment after it is listed.
    this.browser = await until('a connection to the page', () => chromium.connectOverCDP('http://localhost:9333', { noDefaults: true, timeout: 5_000 }).catch(() => undefined));
    this.page = await until('the page', () => this.browser!.contexts()[0]?.pages().find((p) => p.url().includes('androidplatform')));
    this.page.setDefaultTimeout(15_000);
    this.page.on('pageerror', (e) => this.errors.push(String(e))); this.page.on('console', (m) => { if (m.type() === 'error') this.errors.push(m.text()); });
    await this.page.locator('app-root > *').first().waitFor();
    await this.measure();
  }
  /** Where the page is on the screen. */
  async measure(): Promise<void> {
    const box = await until('the web view', () => /class="android\.webkit\.WebView"[^>]*bounds="\[(\d+),(\d+)\]/.exec(layout()));
    this.scale = Number(/(\d+)\s*$/.exec(shell('wm density'))![1]) / 160; this.left = Number(box[1]); this.topEdge = Number(box[2]);
  }
  private at([x, y]: readonly [number, number]): string { return `${Math.round(this.left + x * this.scale)} ${Math.round(this.topEdge + y * this.scale)}`; }
  tap(p: readonly [number, number]): void { shell(`input tap ${this.at(p)}`); }
  hold(p: readonly [number, number]): void { shell(`input swipe ${this.at(p)} ${this.at(p)} 900`); }
  swipe(a: readonly [number, number], b: readonly [number, number], ms = 300): void { shell(`input swipe ${this.at(a)} ${this.at(b)} ${ms}`); }
  /** One stroke through several points, without lifting the finger. */
  draw(points: (readonly [number, number])[]): void { shell(`${points.map((p, i) => `input motionevent ${i === 0 ? 'DOWN' : 'MOVE'} ${this.at(p)}`).join('; ')}; input motionevent UP ${this.at(points.at(-1)!)}`); }
  async press(selector: string): Promise<void> { const e = this.page.locator(selector).first(); await e.scrollIntoViewIfNeeded(); const b = (await e.boundingBox())!; this.tap([b.x + b.width / 2, b.y + b.height / 2]); }
  async go(route: string): Promise<void> { await this.page.evaluate((r) => { location.hash = `#${r}`; }, route); await wait(400); }
  saved(): string[] { return shell('cd /sdcard/Download/Docly 2>/dev/null && find . -type f; true').split(/\r?\n/).filter(Boolean).map((f) => f.slice(2)).sort(); }
  pull(name: string): string { const dir = path.join(root, 'tests/.tmp/android'); mkdirSync(dir, { recursive: true }); const to = path.join(dir, `pulled-${path.basename(name)}`); adb('pull', `/sdcard/Download/Docly/${name}`, to); return to; }
  picture(name: string): void { mkdirSync(path.join(root, 'tests/.tmp/android'), { recursive: true }); writeFileSync(path.join(root, `tests/.tmp/android/${name}.png`), execFileSync(ADB, ['-s', serial!, 'exec-out', 'screencap', '-p'], { maxBuffer: 1 << 28 })); }
  async close(): Promise<void> { await this.browser?.close().catch(() => {}); this.browser = undefined; }
}
/** Puts a file into the downloads of the emulator and gives its address. */
export async function put(file: string): Promise<string> {
  const name = path.basename(file); adb('push', file, `/sdcard/Download/${name}`);
  shell(`content call --uri content://media/ --method scan_file --arg /storage/emulated/0/Download/${name} >/dev/null 2>&1; am broadcast -a android.intent.action.MEDIA_SCANNER_SCAN_FILE -d file:///sdcard/Download/${name} >/dev/null 2>&1; true`);
  const id = await until(`${name} in the media store`, () => /_id=(\d+)/.exec(shell(`content query --uri content://media/external/file --projection _id --where "_display_name='${name}'"`))?.[1]);
  return `content://media/external/file/${id}`;
}
