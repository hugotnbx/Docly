import { open, stat } from 'node:fs/promises';
import path from 'node:path';
import type { InputFile } from '../../../shared/contracts';
import { DoclyError } from './errors';
import type { OpContext } from './operation';
import { encryptionOf, qpdf } from '../tools/qpdf';
import { pdfium, type PdfDoc } from '../tools/pdfium';

export type Need = 'read' | 'extract' | 'modify';
export interface PreparedPdf { file: string; pageCount: number; wasEncrypted: boolean; signed: boolean }

export async function assertPdf(file: string): Promise<void> {
  const { size } = await stat(file);
  if (size === 0) throw new DoclyError('empty', 'This file is empty.');
  const fh = await open(file, 'r');
  const head = Buffer.alloc(1024);
  try { await fh.read(head, 0, 1024, 0); } finally { await fh.close(); }
  if (!head.includes('%PDF-')) throw new DoclyError('unsupported', 'This file is not a PDF.', 'Its extension says PDF, but its content does not.');
}

let counter = 0;

/**
 * Checks a PDF, its password and its permissions, and returns a file the other tools can
 * read directly. Protected files are decrypted into the job's private folder.
 */
export async function preparePdf(ctx: OpContext, input: InputFile, need: Need): Promise<PreparedPdf> {
  await assertPdf(input.path);
  const enc = await encryptionOf(input.path, input.password, ctx.signal);
  let file = input.path;
  if (enc.encrypted) {
    if (enc.needsPassword) {
      throw input.password
        ? new DoclyError('password-wrong', 'The password is not correct.')
        : new DoclyError('password-required', 'This PDF is protected by a password.', 'Enter its password to continue.');
    }
    if ((need === 'modify' && !enc.canModify) || (need === 'extract' && !enc.canExtract)) {
      throw new DoclyError('restricted', `The author of this PDF does not allow ${need === 'modify' ? 'changes' : 'copying its content'}.`, 'Enter the owner password to continue.');
    }
    file = path.join(ctx.workDir, `input-${++counter}.pdf`);
    await qpdf([...(input.password ? [`--password=${input.password}`] : []), '--decrypt', input.path, file], ctx.signal);
  }
  const doc = (await pdfium()).open(file);
  try { return { file, pageCount: doc.pageCount, wasEncrypted: enc.encrypted, signed: doc.signatureCount() > 0 }; } finally { doc.close(); }
}

export function noteProtection(ctx: OpContext, ...pdfs: PreparedPdf[]): void {
  if (pdfs.some((p) => p.wasEncrypted)) ctx.note('The new file is not password-protected. Use Protect to add a password.');
  if (pdfs.some((p) => p.signed)) ctx.note('The original was digitally signed. Signatures are not valid in the new file.');
}

export async function withPdf<T>(file: string, use: (doc: PdfDoc) => Promise<T> | T): Promise<T> {
  const doc = (await pdfium()).open(file);
  try { return await use(doc); } finally { doc.close(); }
}
