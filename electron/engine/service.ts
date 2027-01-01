import { toJobError } from './core/errors';
import { openLogo } from './operations/edit-logo';
import { makeLogo } from './operations/qr-code';
import { cutOutPreview } from './operations/remove-background';
import { preview } from './preview';
import { runJob } from './runner';
import { makeSignature } from './signature';
import { pdfium } from './tools/pdfium';
import type { EngineReply, EngineRequest } from '../../shared/engine-protocol';

const running = new Map<string, AbortController>();

async function handle(m: EngineRequest, post: (m: EngineReply) => void): Promise<EngineReply | undefined> {
  switch (m.type) {
    case 'cancel': running.get(m.id)?.abort(); return undefined;
    case 'warm': await pdfium(); return { id: m.id, type: 'ok', value: true };
    case 'open': return { id: m.id, type: 'ok', value: await preview.open(m.path, m.password) };
    case 'page': return { id: m.id, type: 'ok', value: await preview.page(m.docId, m.index, m.width) };
    case 'text': return { id: m.id, type: 'ok', value: await preview.text(m.docId, m.index) };
    case 'signature': return { id: m.id, type: 'ok', value: await makeSignature(m.source) };
    case 'logo': return { id: m.id, type: 'ok', value: await makeLogo(m.path) };
    case 'cutout': return { id: m.id, type: 'ok', value: await cutOutPreview(m.path) };
    case 'split': return { id: m.id, type: 'ok', value: await openLogo(m.path, m.detail) };
    case 'image': return { id: m.id, type: 'ok', value: await preview.image(m.path, m.width) };
    case 'run': {
      const controller = new AbortController();
      running.set(m.id, controller);
      try {
        const value = await runJob(m.request, controller.signal, (fraction, message) => post({ id: m.id, type: 'progress', fraction, message }));
        return { id: m.id, type: 'ok', value };
      } finally { running.delete(m.id); }
    }
  }
}

/** Answers one request. The answer and any progress go to `post`. */
export async function serve(m: EngineRequest, post: (m: EngineReply) => void): Promise<void> {
  try {
    const reply = await handle(m, post);
    if (reply) post(reply);
  } catch (e) {
    const cause = e instanceof Error && e.cause ? `\ncaused by: ${e.cause instanceof Error ? e.cause.stack : String(e.cause)}` : '';
    post({ id: m.id, type: 'error', error: toJobError(e), detail: `${e instanceof Error ? e.stack : String(e)}${cause}` });
  }
}
