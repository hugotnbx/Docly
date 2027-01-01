import { configure } from '../../electron/engine/core/config';
import { serve } from '../../electron/engine/service';
import type { JobResult } from '../../shared/contracts';
import { OUTPUT, type FromWorker, type ToWorker } from '../protocol';
import { existsSync, mkdirSync, mount, takeBlob } from './memfs';

// The same engine as on the desktop, in a worker of the app's own page.
configure({ vendorDir: '/app/vendor', wasmDir: '/app', fontsDir: '/app/fonts', tempDir: '/tmp' });
mkdirSync('/tmp');
mkdirSync(OUTPUT, { recursive: true });

const post = (m: FromWorker) => postMessage(m);
addEventListener('message', ({ data }: MessageEvent<ToWorker>) => {
  if (data.type === 'mount') { for (const [path, blob] of data.files) mount(path, blob); return; }
  void serve(data, (reply) => {
    if (data.type !== 'run' || reply.type !== 'ok') return post(reply);
    // Results leave this worker's memory: the page saves them on the device.
    post({ ...reply, files: (reply.value as JobResult).outputs.filter((o) => existsSync(o.path)).map((o) => [o.path, takeBlob(o.path)]) });
  });
});
