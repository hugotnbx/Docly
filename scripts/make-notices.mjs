// Collects the licences of everything that ships with Docly into THIRD_PARTY_NOTICES.txt.
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';
process.chdir(path.resolve(import.meta.dirname, '..'));
const seen = new Map();
function add(name, from = '.') {
  let dir = path.resolve(from);
  while (!existsSync(path.join(dir, 'node_modules', name, 'package.json'))) { const up = path.dirname(dir); if (up === dir) return; dir = up; }
  dir = path.join(dir, 'node_modules', name);
  if (seen.has(dir)) return;
  const pkg = JSON.parse(readFileSync(path.join(dir, 'package.json'), 'utf8'));
  const texts = readdirSync(dir).filter((f) => /^(licen[cs]e|copying|notice|third[-_]party)/i.test(f)).flatMap((f) => {
    const p = path.join(dir, f);
    return (statSync(p).isDirectory() ? readdirSync(p).map((x) => path.join(p, x)) : [p]).filter((x) => statSync(x).isFile()).map((x) => readFileSync(x, 'utf8').trim());
  });
  seen.set(dir, { name: pkg.name, version: pkg.version, license: typeof pkg.license === 'string' ? pkg.license : JSON.stringify(pkg.license ?? pkg.licenses), home: pkg.homepage ?? pkg.repository?.url ?? '', text: texts.join('\n\n') });
  for (const d of Object.keys({ ...pkg.dependencies, ...(name === 'sharp' ? { '@img/sharp-win32-x64': '', '@img/sharp-linux-x64': '', '@img/sharp-libvips-linux-x64': '' } : {}) })) add(d, dir);
}
// Shipped as modules, bundled into the engine, or compiled into the interface.
['sharp', 'fontkit', '@embedpdf/pdfium', 'libheif-js', '@cantoo/pdf-lib', 'docx', 'bmp-ts', '@angular/core', '@angular/common', '@angular/router', '@angular/platform-browser', 'rxjs', 'tslib', '@fluentui/svg-icons', 'electron'].forEach((n) => add(n));
const { qpdf, libreoffice } = JSON.parse(readFileSync('vendor/versions.json', 'utf8'));
const rule = '='.repeat(78);
const parts = [`DOCLY - THIRD-PARTY NOTICES\n\nDocly includes the open-source software listed below. Each component keeps its own licence.\n
Separate programs, installed unmodified in resources/vendor and replaceable by the user:
  LibreOffice ${libreoffice} - Mozilla Public License 2.0 (and compatible licences for its parts)
    Full texts: resources/vendor/libreoffice (LICENSE, LICENSE.html, license.txt or NOTICE)
    Source code: https://download.documentfoundation.org/libreoffice/src/
  qpdf ${qpdf} - Apache License 2.0 - https://github.com/qpdf/qpdf
  Fonts in resources/vendor/libreoffice/share/fonts (Liberation, Carlito, Caladea, ...) - SIL Open Font License and others, see the LibreOffice notices
  Fonts in resources/fonts (Caveat, Dancing Script) - SIL Open Font License 1.1, full texts in the same folder\n
LGPL libraries, shipped as separate replaceable files in resources/app.asar.unpacked:
  libvips and its dependencies (used by sharp) - LGPL-3.0 - https://github.com/lovell/sharp-libvips
  libheif and libde265 (libheif-js) - LGPL-3.0 - https://github.com/catdad-experiments/libheif-js\n
Electron also contains Chromium and Node.js; their licences are in LICENSES.chromium.html next to the Docly program.
PDFium: BSD-3-Clause and Apache-2.0, Copyright The PDFium Authors.`];
parts.push(`${rule}\nqpdf ${qpdf}\n${rule}\n${spawnSync(process.platform === 'win32' ? 'vendor/qpdf/qpdf.exe' : 'vendor/qpdf/bin/qpdf', ['--copyright'], { encoding: 'utf8' }).stdout.trim()}`);
for (const p of [...seen.values()].sort((a, b) => a.name.localeCompare(b.name))) parts.push(`${rule}\n${p.name} ${p.version} - ${p.license}\n${p.home}\n${rule}\n${p.text || 'Licence text not included in the package; see the project page.'}`);
writeFileSync('THIRD_PARTY_NOTICES.txt', parts.join('\n\n').replace(/\r?\n/g, process.platform === 'win32' ? '\r\n' : '\n'));
console.log(`notices: ${seen.size} packages`, [...seen.values()].filter((p) => !/MIT|Apache|BSD|ISC|0BSD|LGPL|MPL|Zlib|CC0|Unlicense/i.test(p.license)).map((p) => `${p.name}: ${p.license}`));
