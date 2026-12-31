import { expect, test, vi } from 'vitest';
import type { Job, JobResult } from '../../shared/contracts';

vi.mock('electron', () => ({ app: { getPath: () => 'tests/.tmp' }, utilityProcess: {} }));
vi.mock('../../electron/main/logger', () => ({ log: vi.fn() }));
const { JobQueue } = await import('../../electron/main/jobs');

test('a finished job stays finished when the bookkeeping after it fails', async () => {
  const result: JobResult = { outputs: [{ path: 'a.pdf', size: 1 }], folder: '.', inputSize: 2, outputSize: 1, notes: [] };
  const seen: Job[] = [];
  const idle = vi.fn();
  const queue = new JobQueue({ run: async () => result, cancel: () => {} }, { changed: (j) => seen.push(j), finished: () => { throw Object.assign(new Error('EPERM: recents.json'), { code: 'EPERM' }); }, idle });
  queue.submit([{ operation: 'compress', inputs: [{ path: 'b.pdf' }], options: { level: 'strong' } }]);
  await vi.waitFor(() => expect(queue.busy).toBe(false));
  await vi.waitFor(() => expect(idle).toHaveBeenCalledOnce());
  expect(seen.at(-1)?.status).toBe('done');
});
