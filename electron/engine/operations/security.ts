import path from 'node:path';
import { randomBytes } from 'node:crypto';
import { readFile, writeFile } from 'node:fs/promises';
import { PDFDocument, PDFName } from '@cantoo/pdf-lib';
import { DoclyError } from '../core/errors';
import type { Operation } from '../core/operation';
import { assertPdf, noteProtection, preparePdf } from '../core/pdf-input';
import { encryptionOf, qpdf } from '../tools/qpdf';

export const protect: Operation<'protect'> = {
  id: 'protect',
  suffix: ' - protected',
  async run(ctx, [input], o) {
    if (!o.openPassword && !o.ownerPassword) throw new DoclyError('invalid-options', 'Enter a password.');
    // PDF passwords are limited to 127 bytes; anything longer would be cut silently.
    if ([o.openPassword, o.ownerPassword].some((p) => Buffer.byteLength(p) > 127)) throw new DoclyError('invalid-options', 'The password is too long (127 characters at most).');
    const pdf = await preparePdf(ctx, input, 'modify');
    const restricted = !o.allowPrint || !o.allowCopy || !o.allowEdit;
    // Without a separate owner password, restrictions could be lifted by anyone who can open the file.
    let owner = o.ownerPassword || o.openPassword;
    if (restricted && !o.ownerPassword) {
      owner = randomBytes(24).toString('base64url');
      ctx.note('Restrictions are permanent in this copy because no owner password was set. Keep your original.');
    }
    ctx.progress(0.4, 'Encrypting');
    const file = path.join(ctx.workDir, 'protected.pdf');
    await qpdf([
      pdf.file, '--encrypt', `--user-password=${o.openPassword}`, `--owner-password=${owner}`, '--bits=256',
      `--print=${o.allowPrint ? 'full' : 'none'}`, `--extract=${o.allowCopy ? 'y' : 'n'}`, `--modify=${o.allowEdit ? 'all' : 'none'}`, '--', file,
    ], ctx.signal);
    return { files: [{ file, name: `${ctx.outputName}.pdf` }] };
  },
};

export const unlock: Operation<'unlock'> = {
  id: 'unlock',
  suffix: ' - unlocked',
  async run(ctx, [input]) {
    await assertPdf(input.path);
    const enc = await encryptionOf(input.path, input.password, ctx.signal);
    if (!enc.encrypted) throw new DoclyError('invalid-options', 'This PDF is not protected.');
    if (enc.needsPassword) {
      throw input.password ? new DoclyError('password-wrong', 'The password is not correct.')
        : new DoclyError('password-required', 'This PDF is protected by a password.', 'Enter its password to continue.');
    }
    if (!enc.owner && !enc.canModify) throw new DoclyError('restricted', 'The author restricted changes to this PDF.', 'Enter the owner password to remove its protection.');
    ctx.progress(0.4, 'Removing the password');
    const file = path.join(ctx.workDir, 'unlocked.pdf');
    await qpdf([...(input.password ? [`--password=${input.password}`] : []), '--decrypt', input.path, file], ctx.signal);
    return { files: [{ file, name: `${ctx.outputName}.pdf` }] };
  },
};

export const metadata: Operation<'metadata'> = {
  id: 'metadata',
  suffix: ' - info',
  async run(ctx, [input], o) {
    const pdf = await preparePdf(ctx, input, 'modify');
    noteProtection(ctx, pdf);
    ctx.progress(0.4, 'Updating the document information');
    const doc = await PDFDocument.load(await readFile(pdf.file), { updateMetadata: false });
    doc.setTitle(o.values.title);
    doc.setAuthor(o.values.author);
    doc.setSubject(o.values.subject);
    doc.setKeywords(o.values.keywords ? [o.values.keywords] : []);
    doc.setModificationDate(new Date());
    // The XMP copy of these fields would keep showing the old values in some viewers.
    doc.catalog.delete(PDFName.of('Metadata'));
    const raw = path.join(ctx.workDir, 'metadata-raw.pdf');
    await writeFile(raw, await doc.save({ updateFieldAppearances: false, addDefaultPage: false }));
    const file = path.join(ctx.workDir, 'metadata.pdf');
    await qpdf([raw, file], ctx.signal); // Drops the detached XMP stream.
    return { files: [{ file, name: `${ctx.outputName}.pdf` }] };
  },
};
