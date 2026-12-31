// Downloads the pinned third-party programs, verifies SHA-256, and lays out the
// trimmed copies that get bundled with Docly. Everything stays inside ./vendor.
import { createHash } from 'node:crypto';
import { createReadStream, createWriteStream, existsSync } from 'node:fs';
import { chmod, cp, mkdir, readdir, rename, rm, writeFile } from 'node:fs/promises';
import { spawnSync } from 'node:child_process';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import path from 'node:path';

const root = path.resolve(import.meta.dirname, '..');
const vendor = path.join(root, 'vendor');
const downloads = path.join(vendor, 'downloads');
const force = process.argv.includes('--force');

const windows = process.platform === 'win32';

const PACKAGES = windows ? {
  qpdf: {
    url: 'https://github.com/qpdf/qpdf/releases/download/v12.4.4/qpdf-12.4.4-msvc64.zip',
    sha256: '1923ff288877af3ed67dcf3cfa2ef17eebb7e7b230f6775beeb2aa85dbd6cdad',
    file: 'qpdf.zip',
  },
  libreoffice: {
    url: 'https://download.documentfoundation.org/libreoffice/stable/26.2.7/win/x86_64/LibreOffice_26.2.7_Win_x86-64.msi',
    sha256: '480fecf759fc6393bd614fbf43753eb95a8198fc1a065d41b727e3b664cd1e59',
    file: 'LibreOffice.msi',
  },
} : {
  qpdf: {
    url: 'https://github.com/qpdf/qpdf/releases/download/v12.4.4/qpdf-12.4.4-bin-linux-x86_64.zip',
    sha256: '97a6a97d983827e9e89694b02936c41bd832af0646a7dd0058825cb4f6da4f04',
    file: 'qpdf-linux.zip',
  },
  libreoffice: {
    url: 'https://download.documentfoundation.org/libreoffice/stable/26.2.7/deb/x86_64/LibreOffice_26.2.7_Linux_x86-64_deb.tar.gz',
    sha256: '8cd04a88396a9230264ff784ec89cc090cbfd0960c192483ba2b80fa53939416',
    file: 'LibreOffice-deb.tar.gz',
  },
};

function command(program, args) {
  const r = spawnSync(program, args, { encoding: 'utf8' });
  if (r.status !== 0) throw new Error(`${program} failed: ${r.error ?? r.stderr}`);
}

async function sha256(file) {
  const hash = createHash('sha256');
  await pipeline(createReadStream(file), hash);
  return hash.digest('hex');
}

async function download({ url, sha256: expected, file }) {
  const target = path.join(downloads, file);
  if (!existsSync(target)) {
    console.log(`Downloading ${url}`);
    const res = await fetch(url);
    if (!res.ok) throw new Error(`${url}: HTTP ${res.status}`);
    await pipeline(Readable.fromWeb(res.body), createWriteStream(`${target}.part`));
    await rename(`${target}.part`, target);
  }
  const actual = await sha256(target);
  if (actual !== expected) throw new Error(`Checksum mismatch for ${file}: ${actual}`);
  return target;
}

async function prepareQpdfLinux() {
  const out = path.join(vendor, 'qpdf');
  if (existsSync(path.join(out, 'bin/qpdf')) && !force) return console.log('qpdf: ready');
  const zip = await download(PACKAGES.qpdf);
  const tmp = path.join(downloads, 'qpdf-x');
  for (const dir of [tmp, out]) { await rm(dir, { recursive: true, force: true }); await mkdir(dir, { recursive: true }); }
  command('unzip', ['-q', zip, '-d', tmp]);
  await cp(path.join(tmp, 'bin/qpdf'), path.join(out, 'bin/qpdf'));
  await cp(path.join(tmp, 'lib'), path.join(out, 'lib'), { recursive: true, verbatimSymlinks: true });
  await chmod(path.join(out, 'bin/qpdf'), 0o755);
  console.log('qpdf: prepared');
}

async function prepareQpdf() {
  const out = path.join(vendor, 'qpdf');
  if (existsSync(path.join(out, 'qpdf.exe')) && !force) return console.log('qpdf: ready');
  const zip = await download(PACKAGES.qpdf);
  const tmp = path.join(downloads, 'qpdf-x');
  await rm(tmp, { recursive: true, force: true });
  await mkdir(tmp, { recursive: true });
  const tar = spawnSync(path.join(process.env.SystemRoot ?? 'C:/Windows', 'System32/tar.exe'), ['-xf', zip, '-C', tmp]);
  if (tar.status !== 0) throw new Error(`Could not unpack qpdf: ${tar.stderr}`);
  const bin = path.join(tmp, (await readdir(tmp))[0], 'bin');
  await rm(out, { recursive: true, force: true });
  await mkdir(out, { recursive: true });
  for (const f of await readdir(bin)) {
    if (f === 'qpdf.exe' || f.endsWith('.dll')) await cp(path.join(bin, f), path.join(out, f));
  }
  console.log('qpdf: prepared');
}

// Parts of LibreOffice that headless conversion never uses.
const DROP = [
  /^help(\/|$)/, /^System(64)?(\/|$)/, /^Fonts(\/|$)/, /\.msi$/, /^readmes(\/|$)/,
  /^program\/resource\//, /^program\/python-core/, /^program\/python.*\.(dll|exe|bin)$/,
  /^program\/wizards(\/|$)/, /^program\/(quickstart|updater|update_service)/,
  /^share\/extensions\//, /^share\/gallery(\/|$)/, /^share\/template(\/|$)/, /^share\/wizards(\/|$)/,
  /^share\/autotext(\/|$)/, /^share\/firebird(\/|$)/, /^share\/Scripts(\/|$)/, /^share\/tipoftheday(\/|$)/,
  /^share\/config\/images_(?!colibre\.zip)/,
  /^share\/registry\/res\/(?!.*en-US)/,
  // Java and .NET bridges, Python, PDF import, Explorer extension, scanner support.
  // The database libraries look unused too, but LibreOffice does not start without them.
  /^program\/(jdbclo|java_uno|javaloaderlo|javavmlo|pdfimportlo|updatecheckuilo)\.dll$/,
  /^program\/(classes|shlxthdl|opencl)(\/|$)/, /^program\/(policy\.1\.0\.)?cli_/, /^program\/(javavendors\.xml|python.*|pyuno\.pyd)$/, /^share\/xpdfimport(\/|$)/,
  // Every program except the converter itself.
  /^program\/(?!soffice\.exe$)[^/]+\.exe$/,
];

async function prepareLibreOffice() {
  const out = path.join(vendor, 'libreoffice');
  if (existsSync(path.join(out, 'program/soffice.com')) && !force) return console.log('libreoffice: ready');
  const full = path.join(vendor, 'libreoffice-full');
  if (!existsSync(path.join(full, 'program/soffice.exe'))) {
    const msi = await download(PACKAGES.libreoffice);
    console.log('Extracting LibreOffice (several minutes)...');
    const r = spawnSync('powershell.exe', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File',
      path.join(root, 'scripts/extract-libreoffice.ps1'), '-Msi', msi, '-Target', full], { stdio: 'inherit' });
    if (r.status !== 0) throw new Error(`msiexec extraction failed (${r.status})`);
  }
  await rm(out, { recursive: true, force: true });
  await cp(full, out, {
    recursive: true,
    filter: (src) => {
      const rel = path.relative(full, src).replaceAll('\\', '/');
      return !DROP.some((re) => re.test(rel));
    },
  });
  // Metric-compatible fonts (Carlito for Calibri, Liberation for Arial/Times...) are loaded
  // privately from here, so documents lay out correctly without installing fonts on the PC.
  await cp(path.join(full, 'Fonts'), path.join(out, 'share/fonts/truetype'), { recursive: true });
  console.log('libreoffice: prepared');
}

// The same for Linux. Shared libraries stay complete: many are loaded at startup even when they look unused.
const DROP_LINUX = [
  /^help(\/|$)/, /^readmes(\/|$)/, /^program\/(python-core|wizards|classes|opencl|resource\/(?!common))/,
  /^share\/(extensions|gallery|template|wizards|autotext|firebird|Scripts|tipoftheday|xpdfimport|xdg|man)(\/|$)/,
  /^share\/config\/images_(?!colibre\.zip)/, /^share\/registry\/res\/(?!.*en-US)/,
];

async function prepareLibreOfficeLinux() {
  const out = path.join(vendor, 'libreoffice');
  if (existsSync(path.join(out, 'program/soffice.bin')) && !force) return console.log('libreoffice: ready');
  const archive = await download(PACKAGES.libreoffice);
  const tmp = path.join(downloads, 'libreoffice-x');
  await rm(tmp, { recursive: true, force: true });
  await mkdir(path.join(tmp, 'root'), { recursive: true });
  command('tar', ['-xzf', archive, '-C', tmp]);
  const debs = path.join(tmp, (await readdir(tmp)).find((n) => n.startsWith('LibreOffice')), 'DEBS');
  for (const deb of await readdir(debs)) if (deb.endsWith('.deb') && !/-dict-|-integration|-menus/.test(deb)) command('dpkg-deb', ['-x', path.join(debs, deb), path.join(tmp, 'root')]);
  const opt = path.join(tmp, 'root/opt');
  const full = path.join(opt, (await readdir(opt))[0]);
  await rm(out, { recursive: true, force: true });
  await cp(full, out, { recursive: true, verbatimSymlinks: true, filter: (src) => !DROP_LINUX.some((re) => re.test(path.relative(full, src))) });
  await rm(tmp, { recursive: true, force: true });
  console.log('libreoffice: prepared');
}

await mkdir(downloads, { recursive: true });
await Promise.all(windows ? [prepareQpdf(), prepareLibreOffice()] : [prepareQpdfLinux(), prepareLibreOfficeLinux()]);
await writeFile(path.join(vendor, 'versions.json'), JSON.stringify({ qpdf: '12.4.4', libreoffice: '26.2.7' }, null, 2));
