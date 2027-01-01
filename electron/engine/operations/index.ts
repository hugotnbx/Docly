import type { OperationId } from '../../../shared/contracts';
import type { Operation } from '../core/operation';
import { annotate } from './annotate';
import { compress } from './compress';
import { editLogo } from './edit-logo';
import { imagesToPdf } from './images-to-pdf';
import { officeToPdf } from './office-to-pdf';
import { assemble, merge, rotate, split } from './organize';
import { pdfToDocx } from './pdf-to-docx';
import { pdfToImages } from './pdf-to-images';
import { pdfToText } from './pdf-to-text';
import { metadata, protect, unlock } from './security';
import { qrCode } from './qr-code';
import { removeBackground } from './remove-background';
import { headerFooter, pageNumbers, watermark } from './stamps';

/** The registry. A new tool only has to be added here and to OperationOptions in shared/contracts.ts. */
export const operations: { [K in OperationId]: Operation<K> } = {
  'images-to-pdf': imagesToPdf, 'office-to-pdf': officeToPdf, 'pdf-to-images': pdfToImages, 'pdf-to-text': pdfToText, 'pdf-to-docx': pdfToDocx,
  merge, split, assemble, rotate, compress, watermark, 'page-numbers': pageNumbers, 'header-footer': headerFooter, metadata, protect, unlock, annotate,
  'qr-code': qrCode, 'remove-background': removeBackground, 'edit-logo': editLogo,
};
