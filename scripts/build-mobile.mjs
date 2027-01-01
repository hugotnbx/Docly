// Puts the pages of the Android app together in dist/mobile: the same interface as on the desktop, the engine for a browser, and the bridge between them.
import { build } from 'esbuild';
import { copyFileSync, cpSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { FONTS, SIGNATURE_FONTS } from '../shared/annotation-shapes.ts';
import { engineFiles, engineOptions } from './mobile-bundle.mjs';
process.chdir(path.resolve(import.meta.dirname, '..'));
const out = 'dist/mobile';
rmSync(out, { recursive: true, force: true });
cpSync('dist/ui/browser', out, { recursive: true });
mkdirSync(`${out}/fonts`);

// Nothing may be loaded from elsewhere. The Android app and the tests both send this with every file.
writeFileSync(`${out}/csp.txt`, [
  "default-src 'none'", "script-src 'self' 'wasm-unsafe-eval'", "style-src 'self' 'unsafe-inline'", "img-src 'self' data: blob:", "font-src 'self'", "connect-src 'self'",
  "worker-src 'self'", "base-uri 'self'", "form-action 'none'", "frame-ancestors 'none'",
].join('; '));

const bridgeOnly = { name: 'bridge', setup(b) { b.onResolve({ filter: /^\.\/logger$/ }, () => ({ path: path.resolve('mobile/bridge/logger.ts') })); } };
await Promise.all([
  build({ ...engineOptions, entryPoints: ['mobile/engine/worker.ts'], outfile: `${out}/engine.js` }),
  build({ ...engineOptions, entryPoints: ['mobile/bridge/bridge.ts'], outfile: `${out}/bridge.js`, plugins: [bridgeOnly, ...engineOptions.plugins] }),
  build({ ...engineOptions, entryPoints: ['mobile/bridge/pictures.ts'], outfile: `${out}/pictures.js`, inject: [] }),
]);
for (const [name, from] of Object.entries(engineFiles)) copyFileSync(from, `${out}/${name}`);
const fonts = new Set(['LiberationSans-Regular.ttf', 'LiberationSans-Bold.ttf', ...Object.values(FONTS).flatMap((f) => f.files), ...Object.values(SIGNATURE_FONTS).map((f) => f.file)]);
for (const f of fonts) copyFileSync([`resources/fonts/${f}`, `vendor/libreoffice/share/fonts/truetype/${f}`].find(existsSync) ?? f, `${out}/fonts/${f}`);

// The bridge has to be there before the interface starts.
const page = readFileSync(`${out}/index.html`, 'utf8');
if (!page.includes('<base href="/">')) throw new Error('index.html has changed: there is no place for the bridge.');
writeFileSync(`${out}/index.html`, page.replace('<base href="/">', '<base href="/"><script src="bridge.js"></script>').replace('initial-scale=1"', 'initial-scale=1, maximum-scale=1, viewport-fit=cover, interactive-widget=resizes-content"'));
copyFileSync('dist/notices-android.txt', `${out}/THIRD_PARTY_NOTICES.txt`);
console.log('mobile: built');
