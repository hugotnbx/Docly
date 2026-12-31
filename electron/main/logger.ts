import { appendFileSync, mkdirSync, renameSync, statSync } from 'node:fs';
import path from 'node:path';
import { paths } from './paths';

const LIMIT = 2_000_000;
/** Local log file only. Passwords are never passed to it. */
export function log(level: 'info' | 'warn' | 'error', message: string, detail?: unknown): void {
  const file = paths.log();
  const extra = detail === undefined ? '' : ` ${detail instanceof Error ? detail.stack : typeof detail === 'string' ? detail : JSON.stringify(detail)}`;
  try {
    mkdirSync(path.dirname(file), { recursive: true });
    try { if (statSync(file).size > LIMIT) renameSync(file, `${file}.old`); } catch { /* first write */ }
    appendFileSync(file, `${new Date().toISOString()} ${level.toUpperCase()} ${message}${extra}\n`);
  } catch { /* logging must never break the app */ }
}
