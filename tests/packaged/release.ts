import { spawn, spawnSync, type ChildProcess } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import path from 'node:path';
import { chromium, type Page } from '@playwright/test';
import type { DoclyApi } from '../../shared/contracts';
import { root } from '../e2e/app';

declare global { interface Window { docly: DoclyApi } }
export const windows = process.platform === 'win32';
/** DOCLY_EXE points the tests at an installed copy instead of the unpacked build. */
export const exe = process.env['DOCLY_EXE'] ?? path.join(root, windows ? 'release/win-unpacked/Docly.exe' : 'release/linux-unpacked/docly');
export interface Release { page: Page; dir: string; child: ChildProcess; log(): string; drop(selector: string, files: string[]): Promise<void>; go(route: string): Promise<void>; run(): Promise<void>; close(): Promise<void> }

/** Starts the packaged app as a user would: no developer tools on PATH, and its own profile. */
export async function start(files: string[] = []): Promise<Release> {
  mkdirSync(path.join(root, 'tests/.tmp'), { recursive: true });
  const dir = mkdtempSync(path.join(root, 'tests/.tmp/Ünï packaged '));
  const profile = path.join(dir, 'profile');
  const { HOME, DISPLAY, XAUTHORITY, XDG_RUNTIME_DIR, DBUS_SESSION_BUS_ADDRESS, LANG } = process.env;
  const env = !windows ? { HOME, DISPLAY, XAUTHORITY, XDG_RUNTIME_DIR, DBUS_SESSION_BUS_ADDRESS, LANG, PATH: '/usr/bin:/bin', TMPDIR: process.env['TMPDIR'], DOCLY_USER_DATA: profile } : { SystemRoot: process.env['SystemRoot'], windir: process.env['windir'], PATH: `${process.env['SystemRoot']}\\System32`, TEMP: process.env['TEMP'], TMP: process.env['TMP'], USERPROFILE: process.env['USERPROFILE'], APPDATA: process.env['APPDATA'], LOCALAPPDATA: process.env['LOCALAPPDATA'], DOCLY_USER_DATA: profile };
  const child = spawn(exe, ['--remote-debugging-port=0', ...files], { cwd: dir, env: env as NodeJS.ProcessEnv, stdio: ['ignore', 'pipe', 'pipe'], detached: !windows });
  const address = await new Promise<string>((resolve, reject) => {
    let text = '';
    child.stderr!.on('data', (d) => { text += d; const m = /ws:\/\/\S+/.exec(text); if (m) resolve(m[0]); });
    child.on('exit', (c) => reject(new Error(`Docly ended with ${c}\n${text}`)));
    setTimeout(() => reject(new Error(`No answer from Docly\n${text}`)), 30_000).unref();
  });
  const browser = await chromium.connectOverCDP(address);
  const context = browser.contexts()[0];
  const page = context.pages()[0] ?? await context.waitForEvent('page');
  await page.waitForSelector('main > :nth-child(2)');
  const log = path.join(profile, 'logs/docly.log');
  return {
    page, dir, child, log: () => (existsSync(log) ? readFileSync(log, 'utf8') : ''),
    async drop(selector, list) {
      await page.evaluate(() => { document.querySelector('#test-input')?.remove(); document.body.append(Object.assign(document.createElement('input'), { type: 'file', id: 'test-input', multiple: true, hidden: true })); });
      const cdp = await context.newCDPSession(page);
      const { root: doc } = await cdp.send('DOM.getDocument');
      const { nodeId } = await cdp.send('DOM.querySelector', { nodeId: doc.nodeId, selector: '#test-input' });
      await cdp.send('DOM.setFileInputFiles', { nodeId, files: list });
      await page.evaluate((sel) => {
        const dt = new DataTransfer();
        for (const f of (document.querySelector('#test-input') as HTMLInputElement).files!) dt.items.add(f);
        for (const type of ['dragenter', 'dragover', 'drop']) document.querySelector(sel)!.dispatchEvent(new DragEvent(type, { bubbles: true, cancelable: true, dataTransfer: dt }));
      }, selector);
    },
    async go(route) { await page.evaluate((r) => { location.hash = `#${r}`; }, route); await page.waitForTimeout(200); },
    run: () => page.click('aside footer .btn'),
    async close() {
      const gone = new Promise((r) => (child.exitCode === null ? child.once('exit', r) : r(0)));
      await browser.close().catch(() => {});
      if (windows) spawnSync('taskkill', ['/pid', String(child.pid), '/t', '/f']); // Only the process started above, with its helpers.
      else { try { process.kill(-child.pid!, 'SIGKILL'); } catch { /* already closed */ } }
      await gone;
      // The app's own explanation of a failure, before its folder is removed.
      for (const m of (existsSync(log) ? readFileSync(log, 'utf8') : '').split(/\r?\n(?=\S*\d{4}-)/)) if (/error/i.test(m)) console.log(m.slice(0, 1500));
      // Windows keeps the folder busy for a moment after the processes end. A cleanup problem must not hide a test result.
      for (let i = 0; i < 40; i++) { try { rmSync(dir, { recursive: true, force: true }); return; } catch { await new Promise((r) => setTimeout(r, 250)); } }
      console.log(`could not remove ${dir}: ${readdirSync(dir)}`);
    },
  };
}
