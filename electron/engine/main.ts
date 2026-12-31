import { configure } from './core/config';
import { toJobError } from './core/errors';
import { preview } from './preview';
import { runJob } from './runner';
import { pdfium } from './tools/pdfium';
import type { EngineReply, EngineRequest } from '../../shared/engine-protocol';

// Entry point of the engine utility process. It has no window and never opens network connections.
configure(JSON.parse(process.argv.at(-1)!));

const port = (process as unknown as { parentPort: { on(e: 'message', cb: (m: { data: EngineRequest }) => void): void; postMessage(m: EngineReply): void } }).parentPort;
const running = new Map<string, AbortController>();

async function handle(m: EngineRequest): Promise<EngineReply | undefined> {
  switch (m.type) {
    case 'cancel': running.get(m.id)?.abort(); return undefined;
    case 'warm': await pdfium(); return { id: m.id, type: 'ok', value: true };
    case 'open': return { id: m.id, type: 'ok', value: await preview.open(m.path, m.password) };
    case 'page': return { id: m.id, type: 'ok', value: await preview.page(m.docId, m.index, m.width) };
    case 'text': return { id: m.id, type: 'ok', value: await preview.text(m.docId, m.index) };
    case 'image': return { id: m.id, type: 'ok', value: await preview.image(m.path, m.width) };
    case 'run': {
      const controller = new AbortController();
      running.set(m.id, controller);
      try {
        const value = await runJob(m.request, controller.signal, (fraction, message) => port.postMessage({ id: m.id, type: 'progress', fraction, message }));
        return { id: m.id, type: 'ok', value };
      } finally { running.delete(m.id); }
    }
  }
}

port.on('message', ({ data }) => {
  handle(data).then((reply) => reply && port.postMessage(reply), (e) => {
    const cause = e instanceof Error && e.cause ? `\ncaused by: ${e.cause instanceof Error ? e.cause.stack : String(e.cause)}` : '';
    port.postMessage({ id: data.id, type: 'error', error: toJobError(e), detail: `${e instanceof Error ? e.stack : String(e)}${cause}` });
  });
});
