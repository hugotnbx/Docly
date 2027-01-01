import { configure } from './core/config';
import { serve } from './service';
import type { EngineReply, EngineRequest } from '../../shared/engine-protocol';

// Entry point of the engine utility process. It has no window and never opens network connections.
configure(JSON.parse(process.argv.at(-1)!));

const port = (process as unknown as { parentPort: { on(e: 'message', cb: (m: { data: EngineRequest }) => void): void; postMessage(m: EngineReply): void } }).parentPort;
port.on('message', ({ data }) => void serve(data, (m) => port.postMessage(m)));
