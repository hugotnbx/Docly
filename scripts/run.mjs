// Runs a project tool with a normalised working directory and every cache kept inside the project.
// VS Code opens terminals in "c:\..." while Node resolves "C:\...": Vitest then loads modules twice and fails.
import { spawn } from 'node:child_process';
import { mkdirSync, readFileSync, realpathSync } from 'node:fs';
import path from 'node:path';

const root = realpathSync.native(path.resolve(import.meta.dirname, '..')).replace(/^[a-z]:/, (d) => d.toUpperCase());
const cache = path.join(root, '.cache');
mkdirSync(path.join(cache, 'tmp'), { recursive: true });
const [tool, ...args] = process.argv.slice(2);
// Electron downloads itself on first use; doing it at install time keeps parallel tests from racing for it.
const electronInstall = tool === 'electron-install';
const pkg = path.join(root, 'node_modules', tool === 'ng' ? '@angular/cli' : tool === 'playwright' ? '@playwright/test' : tool === 'tsc' ? 'typescript' : electronInstall ? 'electron' : tool);
const { bin } = JSON.parse(readFileSync(path.join(pkg, 'package.json'), 'utf8'));
const entry = path.join(pkg, electronInstall ? 'install.js' : typeof bin === 'string' ? bin : bin[tool]);
const env = {
  ...process.env, TEMP: path.join(cache, 'tmp'), TMP: path.join(cache, 'tmp'), TMPDIR: path.join(cache, 'tmp'), NG_CLI_ANALYTICS: 'false',
  electron_config_cache: path.join(cache, 'electron'), ELECTRON_BUILDER_CACHE: path.join(cache, 'electron-builder'),
  DOCLY_USER_DATA: process.env.DOCLY_USER_DATA ?? path.join(cache, 'profile'),
};
delete env.ELECTRON_RUN_AS_NODE;
spawn(process.execPath, [entry, ...args], { cwd: root, env, stdio: 'inherit' }).on('close', (code) => process.exit(code ?? 1));
