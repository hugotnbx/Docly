import http from 'node:http';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import { writeFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
import type { AddressInfo } from 'node:net';
import { strFromU8, strToU8, unzipSync, zipSync } from 'fflate';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { sofficePath } from '../../electron/engine/core/config';
import { fixture, read, run, workspace } from '../helpers';

const ws = workspace();
const asked: string[] = [];
const server = http.createServer((q, r) => { asked.push(q.url!); r.end('x'); });
let url = '';
beforeAll(async () => { await new Promise<void>((r) => server.listen(0, '127.0.0.1', r)); url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`; });
afterAll(() => { server.close(); });

/** Documents that try to load something from a server when they are opened. */
async function trackers(): Promise<string[]> {
  const edit = async (from: string, name: string, change: (z: Record<string, string>) => void) => {
    const zip = unzipSync(await read(fixture(from)));
    const text = Object.fromEntries(Object.entries(zip).filter(([n]) => /\.(xml|rels)$/.test(n)).map(([n, d]) => [n, strFromU8(d)]));
    change(text);
    const file = path.join(ws.dir, name);
    await writeFile(file, zipSync({ ...zip, ...Object.fromEntries(Object.entries(text).map(([n, s]) => [n, strToU8(s)])) }));
    return file;
  };
  const docx = await edit('report.docx', 'tracker-word.docx', (z) => {
    const rels = 'word/_rels/document.xml.rels';
    z[rels] = z[rels].replace('</Relationships>', `<Relationship Id="rIdNet" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="${url}/docx.png" TargetMode="External"/></Relationships>`);
    z['word/document.xml'] = z['word/document.xml'].replace(/r:embed="[^"]+"/, 'r:link="rIdNet"');
    expect(z['word/document.xml']).toContain('rIdNet');
  });
  const odt = await edit('report.odt', 'tracker-writer.odt', (z) => {
    z['content.xml'] = z['content.xml'].replace(/xlink:href="Pictures\/[^"]+"/, `xlink:href="${url}/odt.png"`);
    expect(z['content.xml']).toContain('odt.png');
  });
  const rtf = path.join(ws.dir, 'tracker.rtf');
  await writeFile(rtf, `{\\rtf1\\ansi Hello {\\field{\\*\\fldinst INCLUDEPICTURE "${url}/rtf.png" \\\\d}{\\fldrslt }}\\par}`);
  return [docx, odt, rtf];
}

it('documents cannot contact a server while they are converted', async () => {
  const files = await trackers();
  for (const file of files) await run('office-to-pdf', [file], { sheetPerPage: false, pdfA: false }, ws.out);
  expect(asked).toEqual([]);
  // Control: given a web address directly, the same program does reach the server, so an empty list means something.
  const profile = path.join(ws.dir, 'plain-profile'); mkdirSync(profile);
  await new Promise((r) => spawn(sofficePath(), [`-env:UserInstallation=${pathToFileURL(profile).href}`, '--headless', '--convert-to', 'pdf', '--outdir', profile, `${url}/direct.txt`], { stdio: 'ignore' }).on('close', r));
  expect(asked.length).toBeGreaterThan(0);
});
