import { mkdir, open, readFile, readdir, stat, writeFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { config, sofficePath } from '../core/config';
import { DoclyError } from '../core/errors';
import { runProcess } from './process';

// Documents come from anywhere: never run macros and never fetch anything they link to.
const PROFILE = `<?xml version="1.0" encoding="UTF-8"?>
<oor:items xmlns:oor="http://openoffice.org/2001/registry" xmlns:xs="http://www.w3.org/2001/XMLSchema" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance">
<item oor:path="/org.openoffice.Office.Common/Security/Scripting"><prop oor:name="MacroSecurityLevel" oor:op="fuse"><value>3</value></prop></item>
<item oor:path="/org.openoffice.Office.Common/Security/Scripting"><prop oor:name="DisableMacrosExecution" oor:op="fuse"><value>true</value></prop></item>
<item oor:path="/org.openoffice.Office.Common/Security/Scripting"><prop oor:name="DisableActiveContent" oor:op="fuse"><value>true</value></prop></item>
<item oor:path="/org.openoffice.Office.Common/Security/Scripting"><prop oor:name="BlockUntrustedRefererLinks" oor:op="fuse"><value>true</value></prop></item>
<item oor:path="/org.openoffice.Office.Common/Misc"><prop oor:name="FirstRun" oor:op="fuse"><value>false</value></prop></item>
<item oor:path="/org.openoffice.Setup/Office"><prop oor:name="ooSetupInstCompleted" oor:op="fuse"><value>true</value></prop></item>
<item oor:path="/org.openoffice.Office.Calc/Content/Update"><prop oor:name="Link" oor:op="fuse"><value>1</value></prop></item>
<item oor:path="/org.openoffice.Office.Writer/Content/Update"><prop oor:name="Link" oor:op="fuse"><value>0</value></prop></item>
</oor:items>`;

const profileDir = () => path.join(config().tempDir, 'office-profile');
async function ensureProfile(): Promise<string> {
  const user = path.join(profileDir(), 'user');
  const file = path.join(user, 'registrymodifications.xcu');
  if (!existsSync(file)) {
    await mkdir(user, { recursive: true });
    await writeFile(file, PROFILE);
  }
  return pathToFileURL(profileDir()).href;
}

// LibreOffice allows one process per profile, so conversions take turns.
let queue: Promise<unknown> = Promise.resolve();
function exclusive<T>(task: () => Promise<T>): Promise<T> {
  const next = queue.then(task, task);
  queue = next.catch(() => {});
  return next;
}

/** Converts one file with the bundled LibreOffice and returns the path of the result. */
export function officeConvert(input: string, target: string, outDir: string, opts: { signal: AbortSignal; infilter?: string; onStart?: () => void }): Promise<string> {
  return exclusive(async () => {
    const profile = await ensureProfile();
    opts.onStart?.();
    const before = new Set(await readdir(outDir));
    const r = await runProcess(sofficePath(), [
      `-env:UserInstallation=${profile}`, '--headless', '--norestore', '--nolockcheck', '--nodefault', '--nofirststartwizard',
      ...(opts.infilter ? [`--infilter=${opts.infilter}`] : []), '--convert-to', target, '--outdir', outDir, input,
    ], { signal: opts.signal, timeoutMs: 10 * 60_000 });
    if (r.timedOut) throw new DoclyError('conversion', 'This document took longer than 10 minutes to convert, so it was stopped.');
    const ext = `.${target.split(':')[0]}`;
    const created = (await readdir(outDir)).find((f) => !before.has(f) && f.toLowerCase().endsWith(ext));
    if (!created || (await stat(path.join(outDir, created))).size === 0) {
      throw new DoclyError('conversion', 'This document could not be converted.', 'It may be damaged or use features Docly does not support.', { cause: `${r.code}: ${r.stdout} ${r.stderr}` });
    }
    return path.join(outDir, created);
  });
}

const OLE = 'd0cf11e0a1b11ae1';

/**
 * LibreOffice opens damaged files as plain text and "succeeds" with pages of garbage.
 * Checking the container first turns that into a proper error.
 */
export async function validateOffice(file: string, ext: string): Promise<void> {
  const { size } = await stat(file);
  if (size === 0) throw new DoclyError('empty', 'This file is empty.');
  const fh = await open(file, 'r');
  const head = Buffer.alloc(8);
  try { await fh.read(head, 0, 8, 0); } finally { await fh.close(); }
  const ole = head.toString('hex') === OLE;
  const zip = head.toString('latin1').startsWith('PK\x03\x04');
  const broken = () => new DoclyError('corrupted', `This .${ext} file is damaged or is not really a .${ext} file.`);

  if (['docx', 'pptx', 'xlsx'].includes(ext)) {
    if (ole) {
      const data = await readFile(file);
      if (data.includes(Buffer.from('EncryptedPackage', 'utf16le'))) {
        throw new DoclyError('password-required', 'This document is protected by a password.', 'Remove the password in Microsoft Office first, then convert it.');
      }
      return; // An old binary document with a new extension: LibreOffice detects it correctly.
    }
    if (!zip) throw broken();
    const part = { docx: 'word/', pptx: 'ppt/', xlsx: 'xl/' }[ext]!;
    if (!(await zipHas(file, (n) => n.startsWith(part)))) throw broken();
  } else if (['odt', 'odp', 'ods'].includes(ext)) {
    if (!zip || !(await zipHas(file, (n) => n === 'content.xml'))) throw broken();
  } else if (['doc', 'xls', 'ppt'].includes(ext)) {
    if (!ole && !zip && !head.toString('latin1').startsWith('{\\rtf')) throw broken();
  } else if (ext === 'rtf') {
    if (!head.toString('latin1').startsWith('{\\rtf')) throw broken();
  }
}

/** Reads the names in a ZIP's central directory; fails for truncated archives. */
async function zipHas(file: string, match: (name: string) => boolean): Promise<boolean> {
  const fh = await open(file, 'r');
  try {
    const { size } = await fh.stat();
    const tail = Buffer.alloc(Math.min(size, 65_557));
    await fh.read(tail, 0, tail.length, size - tail.length);
    const end = tail.lastIndexOf(Buffer.from('504b0506', 'hex'));
    if (end < 0) return false;
    const dirSize = tail.readUInt32LE(end + 12);
    const dirOffset = tail.readUInt32LE(end + 16);
    if (dirOffset + dirSize > size) return false;
    const dir = Buffer.alloc(dirSize);
    await fh.read(dir, 0, dirSize, dirOffset);
    for (let p = 0; p + 46 <= dir.length && dir.readUInt32LE(p) === 0x02014b50; ) {
      const n = dir.readUInt16LE(p + 28);
      if (match(dir.toString('utf8', p + 46, p + 46 + n))) return true;
      p += 46 + n + dir.readUInt16LE(p + 30) + dir.readUInt16LE(p + 32);
    }
    return false;
  } finally { await fh.close(); }
}
