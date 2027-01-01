import path from 'node:path';

export interface EngineConfig { vendorDir: string; wasmDir: string; tempDir: string; /** Docly's own fonts. */ fontsDir: string; /** The AI model for photos. Missing on Android. */ modelFile?: string }
let current: EngineConfig | undefined;

export function configure(config: EngineConfig): void { current = config; }
export function config(): EngineConfig {
  if (!current) throw new Error('Engine used before configure()');
  return current;
}
const windows = process.platform === 'win32';
export const qpdfPath = () => path.join(config().vendorDir, 'qpdf', windows ? 'qpdf.exe' : 'bin/qpdf');
export const sofficePath = () => path.join(config().vendorDir, 'libreoffice', 'program', windows ? 'soffice.com' : 'soffice');
export const fontPath = (file: string, own = false) => own ? path.join(config().fontsDir, file) : path.join(config().vendorDir, 'libreoffice', 'share', 'fonts', 'truetype', file);
