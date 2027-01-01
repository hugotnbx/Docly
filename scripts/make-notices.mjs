// Collects the licences of everything that ships with Docly into THIRD_PARTY_NOTICES.txt.
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { openSync } from 'fontkit';
import { FONTS, SIGNATURE_FONTS } from '../shared/annotation-shapes.ts';
process.chdir(path.resolve(import.meta.dirname, '..'));
const MIT = (holder) => `MIT License\n\n${holder}\n\nPermission is hereby granted, free of charge, to any person obtaining a copy of this software and associated documentation files (the "Software"), to deal in the Software without restriction, including without limitation the rights to use, copy, modify, merge, publish, distribute, sublicense, and/or sell copies of the Software, and to permit persons to whom the Software is furnished to do so, subject to the following conditions:\n\nThe above copyright notice and this permission notice shall be included in all copies or substantial portions of the Software.\n\nTHE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM, OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE SOFTWARE.`;
let seen = new Map();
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
  // These packages name their licence but do not contain its text.
  if (!texts.length && name.startsWith('onnxruntime')) texts.push(MIT('Copyright (c) Microsoft Corporation'));
  seen.set(dir, { name: pkg.name, version: pkg.version, license: typeof pkg.license === 'string' ? pkg.license : JSON.stringify(pkg.license ?? pkg.licenses), home: pkg.homepage ?? pkg.repository?.url ?? '', text: texts.join('\n\n') });
  // The AI runtime needs its other dependencies only while it is installed.
  for (const d of name === 'onnxruntime-node' ? ['onnxruntime-common'] : Object.keys({ ...pkg.dependencies, ...(name === 'sharp' ? { '@img/sharp-win32-x64': '', '@img/sharp-linux-x64': '', '@img/sharp-libvips-linux-x64': '' } : {}) })) add(d, dir);
}
// Shipped as modules, bundled into the engine, or compiled into the interface.
['sharp', 'onnxruntime-node', 'fontkit', '@embedpdf/pdfium', 'libheif-js', '@cantoo/pdf-lib', 'docx', 'bmp-ts', 'uqr', '@angular/core', '@angular/common', '@angular/router', '@angular/platform-browser', 'rxjs', 'tslib', '@fluentui/svg-icons', 'electron'].forEach((n) => add(n));
const { qpdf, libreoffice } = JSON.parse(readFileSync('vendor/versions.json', 'utf8'));
const rule = '='.repeat(78);
const parts = [`DOCLY - THIRD-PARTY NOTICES\n\nDocly includes the open-source software listed below. Each component keeps its own licence.\n
Separate programs, installed unmodified in resources/vendor and replaceable by the user:
  LibreOffice ${libreoffice} - Mozilla Public License 2.0 (and compatible licences for its parts)
    Full texts: resources/vendor/libreoffice (LICENSE, LICENSE.html, license.txt or NOTICE)
    Source code: https://download.documentfoundation.org/libreoffice/src/
  qpdf ${qpdf} - Apache License 2.0 - https://github.com/qpdf/qpdf
  Fonts in resources/vendor/libreoffice/share/fonts (Liberation, Carlito, Caladea, ...) - SIL Open Font License and others, see the LibreOffice notices
  Fonts in resources/fonts (Caveat, Dancing Script, Great Vibes, Sacramento) - SIL Open Font License 1.1, full texts in the same folder\n
LGPL libraries, shipped as separate replaceable files in resources/app.asar.unpacked:
  libvips and its dependencies (used by sharp) - LGPL-3.0 - https://github.com/lovell/sharp-libvips
  libheif and libde265 (libheif-js) - LGPL-3.0 - https://github.com/catdad-experiments/libheif-js\n
Electron also contains Chromium and Node.js; their licences are in LICENSES.chromium.html next to the Docly program.
PDFium: BSD-3-Clause and Apache-2.0, Copyright The PDFium Authors.
ONNX Runtime contains further open-source parts: https://github.com/microsoft/onnxruntime/blob/main/ThirdPartyNotices.txt\n
Not included, but downloaded when the user asks for it in "Remove background":
  ISNet (isnet-general-use), a neural network by Xuebin Qin and others - Apache License 2.0 - https://github.com/xuebinqin/DIS
    In the ONNX form published by rembg - https://github.com/danielgatis/rembg`];
parts.push(`${rule}\nqpdf ${qpdf}\n${rule}\n${spawnSync(process.platform === 'win32' ? 'vendor/qpdf/qpdf.exe' : 'vendor/qpdf/bin/qpdf', ['--copyright'], { encoding: 'utf8' }).stdout.trim()}`);
const lines = (text) => text.replace(/\r?\n/g, process.platform === 'win32' ? '\r\n' : '\n');
const packages = () => [...seen.values()].sort((a, b) => a.name.localeCompare(b.name)).map((p) => `${rule}\n${p.name} ${p.version} - ${p.license}\n${p.home}\n${rule}\n${p.text || 'Licence text not included in the package; see the project page.'}`);
const check = () => console.log(`notices: ${seen.size} packages`, [...seen.values()].filter((p) => !/MIT|Apache|BSD|ISC|0BSD|LGPL|MPL|Zlib|CC0|Unlicense/i.test(p.license)).map((p) => `${p.name}: ${p.license}`));
writeFileSync('THIRD_PARTY_NOTICES.txt', lines([...parts, ...packages()].join('\n\n')));
check();

// The Android app has the same interface and engine, but WebAssembly instead of native programs, and no LibreOffice.
seen = new Map();
['fontkit', '@embedpdf/pdfium', 'libheif-js', '@cantoo/pdf-lib', 'docx', 'bmp-ts', 'uqr', '@angular/core', '@angular/common', '@angular/router', '@angular/platform-browser', 'rxjs', 'tslib', '@fluentui/svg-icons', '@mssio/qpdf-wasm', '@jsquash/jpeg', 'utif2', 'buffer', 'path-browserify'].forEach((n) => add(n));
const families = new Map();
for (const file of [...Object.values(FONTS).map((f) => f.files[0]), ...Object.values(SIGNATURE_FONTS).map((f) => f.file)]) {
  const font = openSync([`resources/fonts/${file}`, `vendor/libreoffice/share/fonts/truetype/${file}`].find(existsSync)), { license, licenseURL } = font.name.records;
  families.set(font.familyName, `${font.familyName}\n${[font.copyright, license?.en, licenseURL?.en].filter(Boolean).join('\n').trim()}`);
}
const android = [`DOCLY FOR ANDROID - THIRD-PARTY NOTICES\n\nDocly includes the open-source software listed below. Each component keeps its own licence.\n
PDFium: BSD-3-Clause and Apache-2.0, Copyright The PDFium Authors.
libheif and libde265 (libheif-js) - LGPL-3.0 - https://github.com/catdad-experiments/libheif-js
  Shipped as a separate file, assets/web/libheif.js. The source code of Docly and the script that builds this app are at https://github.com/hugotnbx/Docly,
  so that the app can be built with another version of the library.`,
`${rule}\nFonts\n${rule}\n${[...families.values()].join('\n\n')}`, `${rule}\nSIL Open Font License 1.1\n${rule}\n${readFileSync('resources/fonts/LICENSE-GreatVibes.txt', 'utf8').trim()}`];
mkdirSync('dist', { recursive: true });
writeFileSync('dist/notices-android.txt', [...android, ...packages()].join('\n\n').replaceAll('\r', ''));
check();
