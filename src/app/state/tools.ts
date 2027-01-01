import type { FileKind, OperationId, OperationOptions, Settings } from '../../../shared/contracts';
import type { IconName } from '../ui/icons';
import { mobile } from './api';

export type Category = 'convert' | 'organize' | 'annotate' | 'optimize' | 'tools';
export interface Tool {
  id: OperationId | 'editor' | 'sign';
  title: string;
  text: string;
  icon: IconName;
  category: Category;
  accepts: FileKind[];
  action: string;
  /** Not on Android. */
  desktop?: true;
  /** How files become jobs: one job each, or all in one. */
  mode: 'each' | 'together' | 'choice';
  sortable?: boolean;
  formats: string;
}
const ALL: Tool[] = [
  { id: 'images-to-pdf', title: 'Images to PDF', text: 'Turn photos and scans into one tidy PDF, or one PDF each.', icon: 'imageMultiple', category: 'convert', accepts: ['image'], action: 'Create PDF', mode: 'choice', sortable: true, formats: 'JPG, PNG, HEIC, WEBP, BMP, TIFF, GIF' },
  { id: 'office-to-pdf', title: 'Documents to PDF', text: 'Convert Word, Excel, PowerPoint, OpenDocument and text files.', icon: 'docText', category: 'convert', accepts: ['office'], action: 'Convert to PDF', mode: 'each', formats: 'DOCX, DOC, XLSX, XLS, PPTX, PPT, ODT, ODS, ODP, RTF, TXT, CSV', desktop: true },
  { id: 'pdf-to-images', title: 'PDF to images', text: 'Export pages as JPG, PNG, WEBP or TIFF at the resolution you need.', icon: 'image', category: 'convert', accepts: ['pdf'], action: 'Export images', mode: 'each', formats: 'PDF' },
  { id: 'pdf-to-docx', title: 'PDF to Word', text: 'Rebuild an editable Word document with text, tables and pictures.', icon: 'word', category: 'convert', accepts: ['pdf'], action: 'Convert to Word', mode: 'each', formats: 'PDF' },
  { id: 'pdf-to-text', title: 'PDF to text', text: 'Extract the plain text of a document.', icon: 'doc', category: 'convert', accepts: ['pdf'], action: 'Extract text', mode: 'each', formats: 'PDF' },
  { id: 'editor', title: 'Page editor', text: 'Reorder, rotate, delete, duplicate, insert, replace and extract pages visually.', icon: 'grid', category: 'organize', accepts: ['pdf'], action: 'Open', mode: 'together', formats: 'PDF' },
  { id: 'merge', title: 'Merge PDFs', text: 'Combine several documents into one, in the order you choose.', icon: 'merge', category: 'organize', accepts: ['pdf'], action: 'Merge', mode: 'together', sortable: true, formats: 'PDF' },
  { id: 'split', title: 'Split PDF', text: 'Cut a document into ranges, equal parts or single pages.', icon: 'split', category: 'organize', accepts: ['pdf'], action: 'Split', mode: 'each', formats: 'PDF' },
  { id: 'rotate', title: 'Rotate pages', text: 'Turn pages, or make every page portrait or landscape.', icon: 'rotateRight', category: 'organize', accepts: ['pdf'], action: 'Rotate', mode: 'each', formats: 'PDF' },
  { id: 'annotate', title: 'Annotate PDF', text: 'Read a PDF and add text, images and drawings anywhere on its pages.', icon: 'pen', category: 'annotate', accepts: ['pdf'], action: 'Open', mode: 'together', formats: 'PDF' },
  { id: 'sign', title: 'Sign PDF', text: 'Create your signature and place it on a document.', icon: 'signature', category: 'annotate', accepts: ['pdf'], action: 'Open', mode: 'together', formats: 'PDF' },
  { id: 'compress', title: 'Compress PDF', text: 'Make files smaller for email and the web while keeping them readable.', icon: 'compress', category: 'optimize', accepts: ['pdf'], action: 'Compress', mode: 'each', formats: 'PDF' },
  { id: 'watermark', title: 'Watermark', text: 'Stamp text or an image across your pages.', icon: 'watermark', category: 'tools', accepts: ['pdf'], action: 'Add watermark', mode: 'each', formats: 'PDF' },
  { id: 'page-numbers', title: 'Page numbers', text: 'Number pages in the style and corner you like.', icon: 'number', category: 'tools', accepts: ['pdf'], action: 'Add page numbers', mode: 'each', formats: 'PDF' },
  { id: 'header-footer', title: 'Header and footer', text: 'Add a title, date, file name or page count to every page.', icon: 'header', category: 'tools', accepts: ['pdf'], action: 'Add header and footer', mode: 'each', formats: 'PDF' },
  { id: 'remove-background', title: 'Remove background', text: 'Cut people, animals and objects out of photos with an AI that runs on this computer.', icon: 'cutout', category: 'tools', accepts: ['image'], action: 'Save', mode: 'each', formats: 'JPG, PNG, HEIC, WEBP, BMP, TIFF, GIF', desktop: true },
  { id: 'edit-logo', title: 'Edit logo', text: 'Separate a logo or drawing into elements. Recolour, move or delete each one.', icon: 'logo', category: 'tools', accepts: ['image', 'drawing'], action: 'Save', mode: 'each', formats: 'PNG, JPG, SVG, WEBP, HEIC, BMP, TIFF, GIF' },
  { id: 'qr-code', title: 'QR codes', text: 'Make codes for links, text, Wi-Fi and contacts, and keep them in a list.', icon: 'qrCode', category: 'tools', accepts: [], action: 'Save', mode: 'each', formats: '' },
  { id: 'metadata', title: 'Document info', text: 'View and edit the title, author, subject and keywords.', icon: 'tag', category: 'tools', accepts: ['pdf'], action: 'Save info', mode: 'each', formats: 'PDF' },
  { id: 'protect', title: 'Protect', text: 'Encrypt with a password and limit printing, copying or editing.', icon: 'lock', category: 'tools', accepts: ['pdf'], action: 'Protect', mode: 'each', formats: 'PDF' },
  { id: 'unlock', title: 'Unlock', text: 'Remove the password from a PDF when you know it.', icon: 'unlock', category: 'tools', accepts: ['pdf'], action: 'Remove password', mode: 'each', formats: 'PDF' },
];
/** Office documents need LibreOffice, and the AI for photos needs more memory than a phone has. A phone has fewer sections, so compressing joins the other tools. */
export const TOOLS = mobile ? ALL.filter((t) => !t.desktop).map((t): Tool => (t.category === 'optimize' ? { ...t, category: 'tools' } : t)) : ALL;
export const toolById = (id: string) => TOOLS.find((t) => t.id === id);
const OWN_PAGE: Tool['id'][] = ['editor', 'annotate', 'sign', 'remove-background', 'edit-logo', 'qr-code'];
/** Tools that show the work itself instead of a list of files. */
export const hasOwnPage = (t: Tool) => OWN_PAGE.includes(t.id);
export const toolLink = (t: Tool) => (hasOwnPage(t) ? `/${t.id}` : `/tool/${t.id}`);

export function defaultOptions(id: OperationId, s: Settings): OperationOptions[OperationId] {
  const all: OperationOptions = {
    'images-to-pdf': { pageSize: s.pageSize, orientation: 'auto', fit: 'contain', marginMm: 0, quality: s.imageQuality, perPage: 1, gifFrames: 'first' },
    'office-to-pdf': { sheetPerPage: false, pdfA: false },
    'pdf-to-images': { format: 'jpg', dpi: s.dpi, quality: s.imageQuality, pages: '', combine: false },
    'pdf-to-text': { pages: '' }, 'pdf-to-docx': { pages: '', includeImages: true },
    merge: {}, split: { mode: 'ranges', ranges: [''], every: 2 }, assemble: { pages: [] }, annotate: { items: [] }, compress: { level: s.compression },
    watermark: { type: 'text', text: 'CONFIDENTIAL', imagePath: '', color: '#d13438', opacity: 0.25, angle: 45, scale: 70, position: 'center', behind: false, pages: '' },
    'page-numbers': { format: '{n}', position: 'bottom-center', startAt: 1, skipFirst: false, fontSize: 10, marginMm: 10, color: '#333333' },
    'header-footer': { header: ['', '', ''], footer: ['', '', ''], fontSize: 9, marginMm: 10, color: '#444444' },
    metadata: { values: { title: '', author: '', subject: '', keywords: '' } },
    protect: { openPassword: '', ownerPassword: '', allowPrint: true, allowCopy: true, allowEdit: true }, unlock: {},
    rotate: { mode: 'rotate', angle: 90, pages: '' },
    'qr-code': { content: { kind: 'link', url: '' }, design: { dark: '#000000', light: '#ffffff' }, format: 'png' },
    'remove-background': { background: 'none', color: '#ffffff', imagePath: '', format: 'png', crop: false, strokes: [] },
    'edit-logo': { logo: { width: 1, height: 1, items: [] }, format: 'png', width: 1 },
  };
  return structuredClone(all[id]);
}
