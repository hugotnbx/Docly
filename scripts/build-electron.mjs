import { build } from 'esbuild';
import { copyFile, mkdir } from 'node:fs/promises';
import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import sharp from 'sharp';
process.chdir(path.resolve(import.meta.dirname, '..'));
await mkdir('dist/electron', { recursive: true });
const common = { bundle: true, platform: 'node', target: 'node24', format: 'cjs', sourcemap: false, minify: false, logLevel: 'warning', legalComments: 'none' };
await Promise.all([
  build({ ...common, entryPoints: ['electron/main/main.ts'], outfile: 'dist/electron/main.js', external: ['electron'] }),
  build({ ...common, entryPoints: ['electron/preload/preload.ts'], outfile: 'dist/electron/preload.js', external: ['electron'] }),
  // sharp and onnxruntime-node are native, fontkit and PDFium locate files relative to themselves, and libheif-js stays separate because of its LGPL licence.
  build({ ...common, entryPoints: ['electron/engine/main.ts'], outfile: 'dist/electron/engine.js', external: ['electron', 'sharp', 'onnxruntime-node', 'fontkit', '@embedpdf/pdfium', 'libheif-js', 'libheif-js/*'] }),
  copyFile('node_modules/@embedpdf/pdfium/dist/pdfium.wasm', 'dist/electron/pdfium.wasm'),
]);
console.log('electron: built');
// Linux desktops look for the icon as PNG files in standard sizes.
await mkdir('dist/icons', { recursive: true });
await Promise.all([16, 32, 48, 64, 128, 256, 512].map((n) => sharp('resources/docly_logo.png').resize(n, n).png().toFile(`dist/icons/${n}x${n}.png`)));
// A plain byte copy: the original carries download marks (alternate streams) that make packaging fail on a fresh copy.
writeFileSync('dist/docly.ico', readFileSync('resources/docly.ico'));
