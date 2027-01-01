// How the engine is put together for a browser: the same source, with stand-ins for Node and native libraries.
import path from 'node:path';
const at = (p) => path.resolve(import.meta.dirname, '..', p);
const swaps = {
  'node:fs': 'mobile/engine/node-fs.ts', 'node:fs/promises': 'mobile/engine/node-fs-promises.ts', 'node:crypto': 'mobile/engine/node-crypto.ts',
  'node:zlib': 'mobile/engine/node-zlib.ts', 'node:url': 'mobile/engine/node-url.ts', 'node:path': 'node_modules/path-browserify/index.js',
  sharp: 'mobile/engine/sharp.ts', 'libheif-js/wasm-bundle': 'mobile/engine/heif.ts', fontkit: 'node_modules/fontkit/dist/browser/index.js', 'qpdf-program': 'node_modules/@mssio/qpdf-wasm/dist/wasm/qpdf.mjs',
};
export const engineOptions = {
  bundle: true, format: 'iife', platform: 'browser', target: 'chrome120', minify: true, legalComments: 'none', logLevel: 'warning',
  define: { 'import.meta.url': 'self.location.href', global: 'globalThis' }, inject: [at('mobile/engine/globals.ts')],
  plugins: [{
    name: 'docly-mobile',
    setup(build) {
      build.onResolve({ filter: /^(node:|sharp$|libheif-js|fontkit$|qpdf-program$)/ }, (a) => (swaps[a.path] ? { path: at(swaps[a.path]) } : undefined));
      // Some libraries mention these for Node, in code that a browser never reaches. The AI runtime is only used on the desktop.
      build.onResolve({ filter: /^(fs|path|crypto|ws|module|onnxruntime-node)$/ }, () => ({ path: 'none', namespace: 'none' }));
      build.onLoad({ filter: /.*/, namespace: 'none' }, () => ({ contents: 'module.exports = {};' }));
      build.onResolve({ filter: /^\.\.\/tools\/draw-logo$/ }, () => ({ path: at('mobile/engine/draw-logo.ts') }));
      build.onResolve({ filter: /^\.\/process$/ }, (a) => (a.importer.includes('engine') ? { path: at('mobile/engine/process.ts') } : undefined));
    },
  }],
};
/** Files the engine loads while it runs. */
export const engineFiles = {
  'pdfium.wasm': 'node_modules/@embedpdf/pdfium/dist/pdfium.wasm', 'qpdf.wasm': 'node_modules/@mssio/qpdf-wasm/dist/wasm/qpdf.wasm',
  'mozjpeg.wasm': 'node_modules/@jsquash/jpeg/codec/enc/mozjpeg_enc.wasm', 'libheif.js': 'node_modules/libheif-js/libheif-wasm/libheif-bundle.js',
};
