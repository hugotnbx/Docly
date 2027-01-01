// Points the downloads in the README to the version in package.json. `npm version` runs this.
import { readFileSync, writeFileSync } from 'node:fs';

const { version } = JSON.parse(readFileSync('package.json', 'utf8'));
const number = String.raw`\d+\.\d+\.\d+(?:-[\w.]+?)?`;
const before = readFileSync('README.md', 'utf8');
const after = before
  .replace(new RegExp(`(releases/download/v)${number}/`, 'g'), `$1${version}/`)
  .replace(new RegExp(String.raw`(Docly-(?:windows-x64-Setup|linux-x64|android)-)${number}(\.(?:exe|deb|AppImage|apk))`, 'g'), `$1${version}$2`);
if (!after.includes(`releases/download/v${version}/`)) throw new Error('README.md has no download links to update.');
writeFileSync('README.md', after);
