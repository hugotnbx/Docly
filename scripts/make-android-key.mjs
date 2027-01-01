// Creates the key that signs the Android app. It never replaces a key: phones would then refuse every update.
import { spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
process.chdir(path.resolve(import.meta.dirname, '..'));
const file = 'signing/docly-android.p12', secret = 'signing/password.txt';
if (existsSync(file) || existsSync(secret)) throw new Error('There is a key already.');
const jdk = ['.cache/android/jdk', process.env.JAVA_HOME].find((p) => p && existsSync(p)), password = randomBytes(24).toString('base64url');
mkdirSync('signing', { recursive: true });
writeFileSync(secret, `${password}\n`, { mode: 0o600 });
const r = spawnSync(path.resolve(jdk, 'bin/keytool'), ['-genkeypair', '-keystore', file, '-storetype', 'PKCS12', '-storepass:env', 'DOCLY_KEY_PASSWORD', '-alias', 'docly', '-keyalg', 'RSA', '-keysize', '4096', '-validity', '18250', '-dname', 'CN=Docly'], { encoding: 'utf8', env: { ...process.env, DOCLY_KEY_PASSWORD: password } });
if (r.error || r.status) throw new Error(`keytool failed: ${r.error ?? r.stdout + r.stderr}`);
console.log(`Created ${file}. Keep a copy of the folder "signing" in a safe place.`);
