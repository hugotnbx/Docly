import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import path from 'node:path';
import { _electron, type ElectronApplication, type Page } from '@playwright/test';

export const root = path.resolve(__dirname, '../..').replace(/^[a-z]:/, (d) => d.toUpperCase());
export async function browser(): Promise<{ app: ElectronApplication; page: Page; dir: string; close(): Promise<void> }> {
  mkdirSync(path.join(root, 'tests/.tmp'), { recursive: true });
  const dir = mkdtempSync(path.join(root, 'tests/.tmp/mobile-'));
  const env = { ...process.env, DOCLY_PROFILE: path.join(dir, 'profile') } as Record<string, string>;
  delete env['ELECTRON_RUN_AS_NODE'];
  const app = await _electron.launch({ args: [path.join(root, 'tests/mobile/browser.cjs')], cwd: root, env });
  return { app, page: await app.firstWindow(), dir, close: async () => { await app.close(); rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }); } };
}
