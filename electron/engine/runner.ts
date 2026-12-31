import { mkdtemp, rm, stat } from 'node:fs/promises';
import path from 'node:path';
import sharp from 'sharp';
import type { JobRequest, JobResult } from '../../shared/contracts';
import { config } from './core/config';
import { DoclyError, cancelled } from './core/errors';
import type { Operation, OpContext } from './core/operation';
import { baseName, publish, type Staged } from './core/output';
import { operations } from './operations';
import { validateOffice } from './tools/office';
import { pdfium } from './tools/pdfium';
import { checkPdf } from './tools/qpdf';

/** Reopens every result before it is allowed to leave the private folder. */
async function validate(files: Staged[], operation: string, signal: AbortSignal): Promise<void> {
  for (const [i, { file }] of files.entries()) {
    if (signal.aborted) throw cancelled();
    if ((await stat(file)).size === 0) throw new DoclyError('conversion', 'The conversion produced an empty file, so it was not saved.');
    const ext = path.extname(file).slice(1).toLowerCase();
    if (ext === 'pdf') {
      if (operation === 'protect') continue; // Needs the new password; qpdf has just written it successfully.
      (await pdfium()).open(file).close();
      if (i < 20) await checkPdf(file, signal);
    } else if (ext === 'docx') await validateOffice(file, 'docx');
    else if (ext !== 'txt') {
      const meta = await sharp(file, { limitInputPixels: false }).metadata();
      if (!meta.width || !meta.height) throw new DoclyError('conversion', 'The conversion produced an unreadable image, so it was not saved.');
    }
  }
}

export async function runJob(request: JobRequest, signal: AbortSignal, onProgress: (fraction: number, message: string) => void): Promise<JobResult> {
  const operation = operations[request.operation] as Operation | undefined;
  if (!operation) throw new DoclyError('unsupported', 'This tool does not exist.');
  if (!request.inputs.length) throw new DoclyError('invalid-options', 'Add at least one file.');
  let inputSize = 0;
  for (const input of request.inputs) {
    const info = await stat(input.path);
    if (!info.isFile()) throw new DoclyError('unsupported', 'Folders cannot be processed. Add the files inside instead.');
    inputSize += info.size;
  }
  const first = request.inputs[0].path;
  const workDir = await mkdtemp(path.join(config().tempDir, 'job-'));
  const notes: string[] = [];
  let highest = 0;
  const ctx: OpContext = {
    workDir, signal,
    outputName: request.outputName?.trim() || baseName(first) + operation.suffix,
    progress: (f, message) => { highest = Math.max(highest, Math.min(0.97, f)); onProgress(highest, message); },
    note: (text) => { if (!notes.includes(text)) notes.push(text); },
  };
  try {
    const { files, subfolder } = await operation.run(ctx, request.inputs, request.options);
    if (signal.aborted) throw cancelled();
    onProgress(0.97, 'Checking the result');
    await validate(files, request.operation, signal);
    const dir = request.outputDir || path.dirname(first);
    const outputs = files.length ? await publish(files, { dir, subfolder, exactFile: files.length === 1 ? request.outputFile : undefined }, signal) : [];
    return {
      outputs, folder: outputs.length ? path.dirname(outputs[0].path) : path.dirname(first),
      inputSize, outputSize: outputs.reduce((n, f) => n + f.size, 0), notes,
    };
  } finally {
    await rm(workDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }).catch((e) => console.warn('temp cleanup failed', e));
  }
}
