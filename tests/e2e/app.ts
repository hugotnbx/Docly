import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import path from 'node:path';
import { _electron, type ElectronApplication, type Page } from '@playwright/test';

import type { DoclyApi } from '../../shared/contracts';
declare global { interface Window { docly: DoclyApi } }

export const root = path.resolve(__dirname, '../..').replace(/^[a-z]:/, (d) => d.toUpperCase());
export const fixture = (n: string) => path.join(root, 'tests/fixtures', n);

export interface Harness { app: ElectronApplication; page: Page; dir: string; errors: string[]; pick(files: string[]): Promise<void>; pickFolder(d: string): Promise<void>; saveAs(f: string): Promise<void>; restart(): Promise<void>; close(): Promise<void> }

/** Starts the real app with its own profile inside the project. Native dialogs are answered by the test. */
export async function launch(args: string[] = [], variables: Record<string, string> = {}): Promise<Harness> {
  mkdirSync(path.join(root, 'tests/.tmp'), { recursive: true });
  const dir = mkdtempSync(path.join(root, 'tests/.tmp/e2e-'));
  const h = { dir, errors: [] as string[] } as Harness;
  const start = async () => {
    const env = { ...process.env, ...variables, DOCLY_USER_DATA: path.join(dir, 'profile') } as Record<string, string>;
    delete env['ELECTRON_RUN_AS_NODE'];
    h.app = await _electron.launch({ args: ['-r', './tests/e2e/system-keyring.cjs', root, ...args], cwd: root, env });
    h.page = await h.app.firstWindow();
    h.page.on('console', (m) => { if (m.type() === 'error') h.errors.push(m.text()); });
    h.page.on('pageerror', (e) => h.errors.push(String(e)));
    await h.page.waitForSelector('main > :nth-child(2)');
    // Closing with work in progress asks first, which would block a test that is only cleaning up.
    await h.app.evaluate(({ dialog }) => { dialog.showMessageBoxSync = (() => 1) as never; });
  };
  h.pick = (files) => h.app.evaluate(({ dialog }, f) => { dialog.showOpenDialog = (async () => ({ canceled: !f.length, filePaths: f })) as never; }, files);
  h.pickFolder = (d) => h.pick([d]);
  h.saveAs = (f) => h.app.evaluate(({ dialog }, p) => { dialog.showSaveDialog = (async () => ({ canceled: !p, filePath: p })) as never; }, f);
  h.restart = async () => { await h.app.close(); await start(); };
  h.close = async () => {
    await h.app.close();
    // The app's own explanation of anything it did not expect.
    const log = path.join(dir, 'profile/logs/docly.log');
    if (existsSync(log)) for (const m of readFileSync(log, 'utf8').split(/\r?\n(?=\S*\d{4}-)/)) if (/error/i.test(m) && /internal|unexpected|uncaught|unhandled/i.test(m)) console.log(m.slice(0, 1500));
    rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  };
  await start();
  return h;
}
