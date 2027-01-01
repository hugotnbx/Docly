import type { JobError } from '../../shared/contracts';

/** A failure that already has a message for the user. */
export class EngineError extends Error {
  constructor(readonly error: JobError) { super(error.message); }
}
