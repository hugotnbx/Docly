import type { ErrorCode, JobError } from '../../../shared/contracts';
import { PageRangeError } from '../../../shared/page-range';

/** An error whose message is written for the person using Docly. */
export class DoclyError extends Error {
  constructor(readonly code: ErrorCode, message: string, readonly hint?: string, options?: ErrorOptions) {
    super(message, options);
    this.name = 'DoclyError';
  }
}

export const cancelled = () => new DoclyError('cancelled', 'Cancelled.');

/** Turns anything thrown into a message that is safe and useful to show. */
export function toJobError(error: unknown): JobError {
  if (error instanceof DoclyError) return { code: error.code, message: error.message, hint: error.hint };
  if (error instanceof PageRangeError) return { code: 'invalid-range', message: error.message };
  const e = error as NodeJS.ErrnoException;
  switch (e?.code) {
    case 'ENOENT':
      return { code: 'not-found', message: 'The file or folder could not be found.', hint: 'It may have been moved, renamed or deleted.' };
    case 'EACCES': case 'EPERM': case 'EROFS': case 'EBUSY':
      return { code: 'permission', message: 'Access to the file or folder was denied.', hint: 'Close other apps using it, or choose another output folder.' };
    case 'ENOSPC':
      return { code: 'disk-full', message: 'There is not enough free disk space.', hint: 'Free up some space and try again.' };
    case 'ABORT_ERR':
      return { code: 'cancelled', message: 'Cancelled.' };
  }
  if (e?.name === 'AbortError') return { code: 'cancelled', message: 'Cancelled.' };
  return { code: 'internal', message: 'Something unexpected went wrong with this file.', hint: 'Details were saved to the Docly log (Settings › About).' };
}
