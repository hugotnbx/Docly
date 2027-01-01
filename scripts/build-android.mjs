// Builds the Android app from dist/mobile and mobile/android with the plain Android tools: no Gradle, no further libraries.
//   node scripts/build-android.mjs           release/Docly-android-<version>.apk, signed with the release key
//   node scripts/build-android.mjs --debug   dist/android/debug.apk, for tests: pages can be inspected
// Needs Java 17 or later (JAVA_HOME) and the Android SDK (ANDROID_HOME). Both may also be in .cache/android.
import { spawnSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync } from 'node:fs';
import path from 'node:path';
import sharp from 'sharp';
process.chdir(path.resolve(import.meta.dirname, '..'));
const debug = process.argv.includes('--debug'), PLATFORM = 36, OLDEST = 29;
const { version } = JSON.parse(readFileSync('package.json', 'utf8'));
const exe = (p) => (process.platform === 'win32' ? `${p}.exe` : p), find = (what, ...places) => { const p = places.find((x) => x && existsSync(x)); if (!p) throw new Error(`${what} was not found.`); return p; };
const sdk = find('The Android SDK', '.cache/android/sdk', process.env.ANDROID_HOME), jdk = find('Java', '.cache/android/jdk', process.env.JAVA_HOME);
const tools = path.resolve(sdk, 'build-tools', readdirSync(path.join(sdk, 'build-tools')).filter((v) => v.startsWith(`${PLATFORM}.`)).sort().at(-1) ?? 'missing');
const platform = find(`Android platform ${PLATFORM}`, path.resolve(sdk, `platforms/android-${PLATFORM}/android.jar`));
const work = path.resolve('dist/android'), at = (...p) => path.join(work, ...p);
rmSync(work, { recursive: true, force: true });
for (const d of ['classes', 'dex', 'res', 'home', 'assets']) mkdirSync(at(d), { recursive: true });

function run(program, args, options = {}) {
  const r = spawnSync(program, args, { encoding: 'utf8', ...options });
  if (r.error || r.status) throw new Error(`${path.basename(program)} failed: ${r.error ?? ''}\n${r.stdout}\n${r.stderr}`);
  return r.stdout;
}
const java = (jar, main, args, env = {}) => run(path.resolve(jdk, 'bin', exe('java')), [`-Duser.home=${at('home')}`, '-cp', path.join(tools, 'lib', jar), main, ...args], { env: { ...process.env, ...env } });

// The logo is only scaled: all of it fits in the part of the icon that every phone shows.
cpSync('mobile/android/res', at('res'), { recursive: true });
await Promise.all(Object.entries({ mdpi: 1, hdpi: 1.5, xhdpi: 2, xxhdpi: 3, xxxhdpi: 4 }).map(async ([name, k]) => {
  const size = 108 * k, logo = Math.round(56 * k), edge = Math.floor((size - logo) / 2);
  mkdirSync(at('res', `mipmap-${name}`), { recursive: true });
  await sharp('resources/docly_logo.png').resize(logo, logo, { kernel: 'lanczos3' }).extend({ top: edge, left: edge, bottom: size - logo - edge, right: size - logo - edge, background: '#0000' }).png().toFile(at('res', `mipmap-${name}`, 'logo.png'));
}));
if (!existsSync('dist/mobile/index.html')) throw new Error('dist/mobile is missing: run "npm run build:mobile" first.');
cpSync('dist/mobile', at('assets/web'), { recursive: true });

const aapt2 = path.join(tools, exe('aapt2')), [major, minor, patch] = version.split(/[.-]/).map(Number);
run(aapt2, ['compile', '--dir', at('res'), '-o', at('res.zip')]);
run(aapt2, ['link', '-o', at('app.apk'), '-I', platform, '--manifest', 'mobile/android/AndroidManifest.xml', '--min-sdk-version', `${OLDEST}`, '--target-sdk-version', `${PLATFORM}`,
  '--version-code', `${major * 10000 + minor * 100 + patch}`, '--version-name', version, ...(debug ? ['--debug-mode'] : []), at('res.zip')]);
const sources = 'mobile/android/java/app/docly';
run(path.resolve(jdk, 'bin', exe('javac')), ['--release', '17', '-Xlint:all,-options', '-Werror', '-encoding', 'utf8', '-cp', platform, '-d', at('classes'), ...readdirSync(sources).map((f) => path.join(sources, f))]);
java('d8.jar', 'com.android.tools.r8.D8', [debug ? '--debug' : '--release', '--min-api', `${OLDEST}`, '--lib', platform, '--output', at('dex'), ...readdirSync(at('classes/app/docly')).map((f) => at('classes/app/docly', f))]);
const aapt = path.join(tools, exe('aapt'));
run(aapt, ['add', at('app.apk'), 'classes.dex'], { cwd: at('dex') });
// Not with "aapt2 link -A": on Windows that writes names with backslashes, which Android does not find.
const web = readdirSync(at('assets'), { recursive: true, withFileTypes: true }).filter((f) => f.isFile()).map((f) => path.relative(work, path.join(f.parentPath, f.name)).replaceAll('\\', '/'));
run(aapt, ['add', at('app.apk'), ...web], { cwd: work });
const inside = new Set(run(aapt, ['list', at('app.apk')]).split(/\r?\n/));
for (const f of ['classes.dex', ...web]) if (!inside.has(f)) throw new Error(`${f} is missing in the app.`);
run(path.join(tools, exe('zipalign')), ['-P', '16', '-f', '4', at('app.apk'), at('aligned.apk')]);

// Phones only accept an update that is signed with the same key as the installed version.
let key = { file: process.env.DOCLY_ANDROID_KEY || 'signing/docly-android.p12', password: process.env.DOCLY_ANDROID_KEY_PASSWORD || (existsSync('signing/password.txt') ? readFileSync('signing/password.txt', 'utf8').trim() : '') };
if (debug) {
  // Kept between builds, so that a new test version can replace the previous one.
  key = { file: path.resolve('.cache/android-debug.p12'), password: 'docly-debug' };
  mkdirSync('.cache', { recursive: true });
  if (!existsSync(key.file)) run(path.resolve(jdk, 'bin', exe('keytool')), ['-genkeypair', '-keystore', key.file, '-storetype', 'PKCS12', '-storepass', key.password, '-alias', 'docly', '-keyalg', 'RSA', '-keysize', '2048', '-validity', '3650', '-dname', 'CN=Docly test']);
} else if (!existsSync(key.file) || !key.password) throw new Error('The release key is missing. See ARCHITECTURE.md, "Android".');
const out = debug ? at('debug.apk') : path.resolve(`release/Docly-android-${version}.apk`);
mkdirSync(path.dirname(out), { recursive: true });
java('apksigner.jar', 'com.android.apksigner.ApkSignerTool', ['sign', '--ks', path.resolve(key.file), '--ks-pass', 'env:DOCLY_KEY_PASSWORD', '--v4-signing-enabled', 'false', '--out', out, at('aligned.apk')], { DOCLY_KEY_PASSWORD: key.password });
java('apksigner.jar', 'com.android.apksigner.ApkSignerTool', ['verify', '--Werr', out]);
console.log(`android: ${path.relative('.', out)}, ${(statSync(out).size / 1048576).toFixed(1)} MB`);
