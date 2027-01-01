/** Types shared by the UI, the main process and the engine. No runtime dependencies. */

export type PageSizeId = 'a3' | 'a4' | 'a5' | 'letter' | 'legal' | 'fit';
export type Orientation = 'auto' | 'portrait' | 'landscape';
export type CompressionLevel = 'light' | 'balanced' | 'strong';
export type ImageFormat = 'jpg' | 'png' | 'webp' | 'tiff';
export type Rotation = 0 | 90 | 180 | 270;

export interface InputFile {
  path: string;
  password?: string;
  /** Page selection such as "1-3, 7". Empty or missing means every page. */
  pages?: string;
}

export interface ImagesToPdfOptions {
  pageSize: PageSizeId;
  orientation: Orientation;
  fit: 'contain' | 'cover' | 'original';
  marginMm: number;
  /** 1-100. 100 keeps the pixels lossless. */
  quality: number;
  perPage: 1 | 2 | 4 | 6;
  gifFrames: 'first' | 'all';
}
export interface OfficeToPdfOptions {
  /** Spreadsheets only: one page per sheet instead of the document's own print layout. */
  sheetPerPage: boolean;
  pdfA: boolean;
}
export interface PdfToImagesOptions {
  format: ImageFormat;
  dpi: number;
  quality: number;
  pages: string;
  /** TIFF only: one multi-page file. */
  combine: boolean;
}
export interface PdfToTextOptions { pages: string }
export interface PdfToDocxOptions { pages: string; includeImages: boolean }
export type MergeOptions = Record<string, never>;
export interface SplitOptions {
  mode: 'ranges' | 'every' | 'single';
  /** One output per entry, e.g. ["1-3", "4-6, 9"]. */
  ranges: string[];
  every: number;
}
export type PageRef =
  | { kind: 'page'; source: number; page: number; rotate: Rotation }
  | { kind: 'blank'; width: number; height: number };
export interface AssembleOptions { pages: PageRef[] }
export interface CompressOptions { level: CompressionLevel }
export type Anchor = 'top-left' | 'top-center' | 'top-right' | 'center' | 'bottom-left' | 'bottom-center' | 'bottom-right';
export interface WatermarkOptions {
  type: 'text' | 'image';
  text: string;
  imagePath: string;
  color: string;
  opacity: number;
  angle: number;
  /** Percentage of the page width. */
  scale: number;
  position: Anchor | 'tile';
  behind: boolean;
  pages: string;
}
export interface PageNumbersOptions {
  /** Tokens: {n} and {total}. */
  format: string;
  position: Exclude<Anchor, 'center'>;
  startAt: number;
  skipFirst: boolean;
  fontSize: number;
  marginMm: number;
  color: string;
}
export interface HeaderFooterOptions {
  /** Tokens: {page}, {total}, {date}, {file}. */
  header: [string, string, string];
  footer: [string, string, string];
  fontSize: number;
  marginMm: number;
  color: string;
}
export interface PdfMetadata { title: string; author: string; subject: string; keywords: string }
export interface MetadataOptions { values: PdfMetadata }
export interface ProtectOptions {
  openPassword: string;
  ownerPassword: string;
  allowPrint: boolean;
  allowCopy: boolean;
  allowEdit: boolean;
}
export type UnlockOptions = Record<string, never>;
export interface RotateOptions { mode: 'rotate' | 'portrait' | 'landscape'; angle: 90 | 180 | 270; pages: string }

export type DrawShape = 'pen' | 'highlighter' | 'line' | 'arrow' | 'rectangle' | 'ellipse';
export type Point = [x: number, y: number];
/** `font` is a key of FONTS in annotation-shapes.ts. */
export interface TextStyle { font: string; size: number; bold: boolean; italic: boolean; color: string }
export interface TextRun extends TextStyle { text: string }
/** Something added to a page. Positions are in points from the top left of the page as displayed; pages count from 1. */
export type Annotation = { page: number } & (
  | { kind: 'text'; x: number; y: number; /** Every line has at least one run, which may be empty. */ lines: TextRun[][] }
  /** `path` is a file the user chose, or a PNG as a data URL. */
  | { kind: 'image'; x: number; y: number; width: number; height: number; path: string }
  /** A filled outline, stretched from its own size to the given one. */
  | { kind: 'ink'; x: number; y: number; width: number; height: number; path: string; size: [width: number, height: number]; color: string }
  | { kind: 'draw'; shape: DrawShape; points: Point[]; color: string; width: number }
);
export const isPngData = (path: string) => path.startsWith('data:image/png;base64,');
/** The shape of a signature: an outline without a colour, or a picture (PNG data URL) without its background. */
export type SignatureArt = { width: number; height: number } & ({ kind: 'ink'; path: string } | { kind: 'picture'; image: string });
export type SignatureSource = { text: string; font: string } | { path: string };
export type Signature = SignatureArt & { id: string; color: string };
export const MAX_SIGNATURES = 12;
export interface AnnotateOptions { items: Annotation[] }

/** What a QR code says. Everything is written in the code itself, so it works without a server and does not expire. */
export type QrContent =
  | { kind: 'link'; url: string }
  | { kind: 'text'; text: string }
  | { kind: 'wifi'; network: string; password: string; security: 'WPA' | 'WEP' | 'nopass'; hidden: boolean }
  | { kind: 'contact'; firstName: string; lastName: string; company: string; phone: string; email: string; website: string }
  | { kind: 'email'; to: string; subject: string; message: string }
  | { kind: 'phone'; number: string };
export type QrKind = QrContent['kind'];
/** `logo` is a PNG as a data URL, shown in the middle. */
export interface QrDesign { dark: string; light: string; logo?: string }
export interface QrCode { id: string; name: string; content: QrContent; design: QrDesign; createdAt: number; changedAt: number }
export type QrFormat = 'png' | 'svg' | 'pdf';
export interface QrCodeOptions { content: QrContent; design: QrDesign; format: QrFormat }

/** A line painted over a photo. Positions and size are shares of the width and height (size: of the width). */
export interface BrushStroke { erase: boolean; size: number; points: Point[] }
export interface RemoveBackgroundOptions {
  background: 'none' | 'color' | 'image';
  color: string;
  imagePath: string;
  format: 'png' | 'webp' | 'jpg';
  /** Cut away the empty space around the subject. */
  crop: boolean;
  strokes: BrushStroke[];
}
/** Moves, turns and sizes an element, like the matrix of an SVG. */
export type Matrix = [a: number, b: number, c: number, d: number, e: number, f: number];
/** Positions are those of the element before `at` is applied. A picture shows the original pixels, for areas that no colour or gradient describes. */
export type LogoFill =
  | { kind: 'solid'; color: string }
  | { kind: 'gradient'; from: Point; to: Point; stops: { at: number; color: string }[] }
  | { kind: 'picture'; x: number; y: number; width: number; height: number; image: string };
/** One shape of a logo, as an SVG path of M, L, C and Z. */
export interface LogoItem { id: number; name: string; d: string; at: Matrix; fill: LogoFill; opacity: number; hidden?: true; group?: number }
/** The lowest element comes first. */
export interface Logo { width: number; height: number; items: LogoItem[]; /** Came with its elements from a file that Docly saved. */ own?: true }
/** 1: only the large shapes, 5: every detail. */
export type LogoDetail = 1 | 2 | 3 | 4 | 5;
export type LogoFormat = 'png' | 'svg' | 'pdf';
/** `width`: of the PNG, in pixels. */
export interface EditLogoOptions { logo: Logo; format: LogoFormat; width: number }
/** The AI model that finds the subject of a photo. Downloaded once, when the user asks for it. */
export interface ModelInfo { status: 'missing' | 'downloading' | 'ready'; size: number; received: number; error?: JobError }

export interface OperationOptions {
  'images-to-pdf': ImagesToPdfOptions;
  'office-to-pdf': OfficeToPdfOptions;
  'pdf-to-images': PdfToImagesOptions;
  'pdf-to-text': PdfToTextOptions;
  'pdf-to-docx': PdfToDocxOptions;
  merge: MergeOptions;
  split: SplitOptions;
  assemble: AssembleOptions;
  compress: CompressOptions;
  watermark: WatermarkOptions;
  'page-numbers': PageNumbersOptions;
  'header-footer': HeaderFooterOptions;
  metadata: MetadataOptions;
  protect: ProtectOptions;
  unlock: UnlockOptions;
  rotate: RotateOptions;
  annotate: AnnotateOptions;
  'qr-code': QrCodeOptions;
  'remove-background': RemoveBackgroundOptions;
  'edit-logo': EditLogoOptions;
}
export type OperationId = keyof OperationOptions;

export interface JobRequest<K extends OperationId = OperationId> {
  operation: K;
  inputs: InputFile[];
  options: OperationOptions[K];
  /** Folder to write to. Missing means next to the first input. */
  outputDir?: string;
  /** Base name without extension. Missing means derived from the first input. */
  outputName?: string;
  /** Exact file chosen in a Save dialog, which already asked about replacing. */
  outputFile?: string;
}

export type ErrorCode =
  | 'cancelled' | 'corrupted' | 'unsupported' | 'empty' | 'not-found' | 'password-required' | 'password-wrong'
  | 'restricted' | 'invalid-range' | 'invalid-options' | 'permission' | 'disk-full' | 'no-text' | 'too-large' | 'conversion' | 'internal';
export interface JobError { code: ErrorCode; message: string; hint?: string }

export interface OutputFile { path: string; size: number }
export interface JobResult {
  outputs: OutputFile[];
  /** Folder that contains the outputs. */
  folder: string;
  inputSize: number;
  outputSize: number;
  notes: string[];
}
export type JobStatus = 'queued' | 'running' | 'done' | 'failed' | 'cancelled';
export interface Job {
  id: string;
  batchId: string;
  operation: OperationId;
  title: string;
  inputs: { path: string; name: string }[];
  status: JobStatus;
  progress: number;
  message: string;
  createdAt: number;
  result?: JobResult;
  error?: JobError;
}

export type FileKind = 'pdf' | 'image' | 'drawing' | 'office' | 'unsupported';
export interface FileInfo {
  path: string;
  name: string;
  size: number;
  kind: FileKind;
  error?: JobError;
}
export interface PageInfo { width: number; height: number }
export interface PdfInfo {
  docId: string;
  path: string;
  name: string;
  size: number;
  pages: PageInfo[];
  version: string;
  encrypted: boolean;
  metadata: PdfMetadata & { creator: string; producer: string; created: string; modified: string };
}

/** A piece of text on a page: one line, or a part of it. `edges[i]` is where character i ends, in points. */
export interface TextLine { chars: string[]; edges: number[]; x: number; y: number; height: number }
/** `allowed` is false when the author does not permit copying. */
export interface PageText { allowed: boolean; lines: TextLine[] }

export interface Settings {
  theme: 'system' | 'light' | 'dark';
  outputMode: 'source' | 'folder';
  outputFolder: string;
  pageSize: PageSizeId;
  imageQuality: number;
  dpi: number;
  compression: CompressionLevel;
  showRecents: boolean;
  openFolderWhenDone: boolean;
}
export const DEFAULT_SETTINGS: Settings = {
  theme: 'system', outputMode: 'source', outputFolder: '', pageSize: 'a4', imageQuality: 85, dpi: 150,
  compression: 'balanced', showRecents: true, openFolderWhenDone: false,
};

export interface RecentItem { id: string; operation: OperationId; title: string; path: string; size: number; at: number }
export interface AppInfo { version: string; electron: string; tempBytes: number; logFile: string }
export type Reply<T> = { ok: true; value: T } | { ok: false; error: JobError };

export const IMAGE_EXTENSIONS = ['jpg', 'jpeg', 'png', 'heic', 'heif', 'webp', 'bmp', 'tif', 'tiff', 'gif'];
export const DRAWING_EXTENSIONS = ['svg'];
export const OFFICE_EXTENSIONS = ['docx', 'doc', 'odt', 'rtf', 'txt', 'pptx', 'ppt', 'odp', 'xlsx', 'xls', 'ods', 'csv'];

export function extensionOf(name: string): string {
  const m = /\.([^.\\/]+)$/.exec(name);
  return m ? m[1].toLowerCase() : '';
}
export function kindOf(name: string): FileKind {
  const ext = extensionOf(name);
  if (ext === 'pdf') return 'pdf';
  if (IMAGE_EXTENSIONS.includes(ext)) return 'image';
  if (DRAWING_EXTENSIONS.includes(ext)) return 'drawing';
  if (OFFICE_EXTENSIONS.includes(ext)) return 'office';
  return 'unsupported';
}

/** API exposed to the UI by the preload script. */
export interface DoclyApi {
  /** 'win32', 'linux' or 'android'. */
  readonly platform: string;
  pickFiles(kind: FileKind[], multiple: boolean): Promise<FileInfo[]>;
  pickFolder(): Promise<string | null>;
  pickSavePath(suggestedName: string, sourcePath?: string): Promise<string | null>;
  registerDropped(files: File[]): Promise<FileInfo[]>;
  openPdf(path: string, password?: string): Promise<Reply<PdfInfo>>;
  /** Text of a page, for selecting and copying. */
  pageText(docId: string, index: number): Promise<PageText>;
  /** Makes a signature from a typed name, or from a picture of one on paper. */
  makeSignature(source: SignatureSource): Promise<Reply<SignatureArt>>;
  getSignatures(): Promise<Signature[]>;
  /** False where the system cannot protect saved signatures: they then last until Docly closes. */
  keepsSignatures(): Promise<boolean>;
  setSignatures(list: Signature[]): Promise<void>;
  getQrCodes(): Promise<QrCode[]>;
  /** False when the list could not be written. It then lasts until Docly closes. */
  setQrCodes(list: QrCode[]): Promise<boolean>;
  /** A small copy of a picture, as a PNG data URL, for the middle of a QR code. */
  makeLogo(path: string): Promise<Reply<string>>;
  /** The photo without its background, as a WebP picture small enough for the screen. */
  cutOut(path: string): Promise<Reply<Uint8Array>>;
  /** Separates a picture of a logo or drawing into its elements. */
  splitLogo(path: string, detail: LogoDetail): Promise<Reply<Logo>>;
  modelInfo(): Promise<ModelInfo>;
  /** Ends when the model is there, or when the download failed or was cancelled. */
  downloadModel(): Promise<ModelInfo>;
  cancelModel(): Promise<void>;
  removeModel(): Promise<ModelInfo>;
  onModel(listener: (info: ModelInfo) => void): () => void;
  submit(requests: JobRequest[]): Promise<Job[]>;
  cancel(jobIds: string[]): Promise<void>;
  retry(jobId: string, password?: string): Promise<Job | null>;
  onJob(listener: (job: Job) => void): () => void;
  onOpenFiles(listener: (files: FileInfo[]) => void): () => void;
  getSettings(): Promise<Settings>;
  setSettings(patch: Partial<Settings>): Promise<Settings>;
  onTheme(listener: (dark: boolean) => void): () => void;
  isDark(): Promise<boolean>;
  /** Name of the document with unsaved edits, or '' when there are none. */
  setUnsaved(name: string): Promise<void>;
  getRecents(): Promise<RecentItem[]>;
  clearRecents(): Promise<void>;
  openPath(path: string): Promise<string>;
  /** On Android, where folders are of little use, this shares the file instead. */
  showInFolder(path: string): Promise<void>;
  appInfo(): Promise<AppInfo>;
  clearTemp(): Promise<number>;
  openLogs(): Promise<void>;
  openLicenses(): Promise<void>;
}
