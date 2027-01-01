import { protocol } from 'electron';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { FONTS, SIGNATURE_FONTS } from '../../shared/annotation-shapes';
import type { EngineHost } from './engine-host';
import { isAllowed } from './access';
import { paths } from './paths';

const TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.png': 'image/png', '.svg': 'image/svg+xml', '.ico': 'image/x-icon', '.woff2': 'font/woff2', '.json': 'application/json',
};
// connect-src 'none' means the interface cannot reach the network at all.
const CSP = "default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' docly: data:; font-src 'self'; connect-src 'none'; base-uri 'self'; form-action 'none'; frame-ancestors 'none'";

export function registerScheme(): void {
  protocol.registerSchemesAsPrivileged([{ scheme: 'docly', privileges: { standard: true, secure: true, supportFetchAPI: false } }]);
}

/** docly://app serves the interface; docly://page and docly://image serve previews. */
export function handleProtocol(engine: EngineHost): void {
  const notFound = () => new Response('Not found', { status: 404 });
  const picture = (data: Uint8Array) => new Response(data as Uint8Array<ArrayBuffer>, { headers: { 'content-type': 'image/webp', 'cache-control': 'max-age=3600' } });
  protocol.handle('docly', async (request) => {
    try {
      const url = new URL(request.url);
      const width = Number(url.searchParams.get('w')) || 200;
      if (url.host === 'app') {
        // The fonts written into PDFs, so that text looks the same on screen.
        const name = /^\/fonts\/([\w-]+\.ttf)$/.exec(url.pathname)?.[1];
        const font = name && Object.values(FONTS).find((f) => f.files.includes(name)), own = font ? font.own : Object.values(SIGNATURE_FONTS).some((f) => f.file === name);
        if (name && (font || own)) return new Response(await readFile(own ? path.join(paths.fonts(), name) : path.join(paths.vendor(), 'libreoffice/share/fonts/truetype', name)), { headers: { 'content-type': 'font/ttf', 'cache-control': 'max-age=3600' } });
        const root = paths.ui();
        const file = path.normalize(path.join(root, decodeURIComponent(url.pathname === '/' ? '/index.html' : url.pathname)));
        if (!file.startsWith(root + path.sep)) return notFound();
        return new Response(await readFile(file), { headers: { 'content-type': TYPES[path.extname(file)] ?? 'application/octet-stream', 'content-security-policy': CSP, 'x-content-type-options': 'nosniff' } });
      }
      if (url.host === 'page') {
        const [, docId, index] = url.pathname.split('/');
        return picture(await engine.page(docId, Number(index), width));
      }
      if (url.host === 'image') {
        const file = url.searchParams.get('path') ?? '';
        return isAllowed(file) ? picture(await engine.image(file, width)) : notFound();
      }
    } catch { /* The UI shows a placeholder for pictures that fail to load. */ }
    return notFound();
  });
}
