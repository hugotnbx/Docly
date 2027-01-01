import type { InputFile, OperationId, OperationOptions } from '../../../shared/contracts';
import type { Staged } from './output';
import { cancelled } from './errors';

export interface OpContext {
  /** Private scratch folder, deleted when the job ends for any reason. */
  workDir: string;
  signal: AbortSignal;
  progress(fraction: number, message: string): void;
  note(text: string): void;
  /** Base name for outputs, without extension. */
  outputName: string;
}
export interface OpOutput {
  files: Staged[];
  /** Put the files in a new subfolder of the output folder. */
  subfolder?: string;
}
/** Every conversion and PDF tool implements this. Add new ones to operations/index.ts. */
export interface Operation<K extends OperationId = OperationId> {
  id: K;
  /** Appended to the output name, e.g. " - compressed". */
  suffix: string;
  /** False for tools that make something from nothing. */
  needsFiles?: false;
  run(ctx: OpContext, inputs: InputFile[], options: OperationOptions[K]): Promise<OpOutput>;
}
export function checkCancelled(signal: AbortSignal): void {
  if (signal.aborted) throw cancelled();
}
/** Lets cancellation messages and other requests through between CPU-heavy steps. */
export const breathe = () => new Promise<void>((r) => setImmediate(r));
