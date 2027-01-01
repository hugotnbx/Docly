/** Geometry used both on screen and in the saved PDF, so the two always match. */
import type { DrawShape, Point } from './contracts';

export const LINE_HEIGHT = 1.2;
/** Distance from the top of a line to its baseline for a font size of 1. The same for every font, so mixed lines stay aligned. */
export const BASELINE = 0.93;

/** Files are in the order regular, bold, italic, bold italic. */
export interface FontInfo { name: string; hint: string; files: [string, string, string, string]; own?: boolean }
const styles = (base: string, regular = '-Regular', italic = 'Italic'): FontInfo['files'] => [`${base}${regular}.ttf`, `${base}-Bold.ttf`, `${base}-${italic}.ttf`, `${base}-Bold${italic}.ttf`];
const upright = (base: string): FontInfo['files'] => [`${base}-Regular.ttf`, `${base}-Bold.ttf`, `${base}-Regular.ttf`, `${base}-Bold.ttf`];
/** Open fonts that ship with Docly. `own` ones are in resources/fonts, the others come with LibreOffice. */
export const FONTS: Record<string, FontInfo> = {
  sans: { name: 'Liberation Sans', hint: 'like Arial', files: styles('LiberationSans') },
  narrow: { name: 'Liberation Sans Narrow', hint: 'like Arial Narrow', files: styles('LiberationSansNarrow') },
  carlito: { name: 'Carlito', hint: 'like Calibri', files: styles('Carlito') },
  noto: { name: 'Noto Sans', hint: '', files: styles('NotoSans') },
  dejavu: { name: 'DejaVu Sans', hint: 'like Verdana', files: styles('DejaVuSans', '', 'Oblique') },
  rubik: { name: 'Rubik', hint: 'rounded', files: styles('Rubik') },
  serif: { name: 'Liberation Serif', hint: 'like Times New Roman', files: styles('LiberationSerif') },
  caladea: { name: 'Caladea', hint: 'like Cambria', files: styles('Caladea') },
  'noto-serif': { name: 'Noto Serif', hint: '', files: styles('NotoSerif') },
  libertine: { name: 'Linux Libertine', hint: 'book', files: ['LinLibertine_R_G.ttf', 'LinLibertine_RB_G.ttf', 'LinLibertine_RI_G.ttf', 'LinLibertine_RBI_G.ttf'] },
  gentium: { name: 'Gentium Basic', hint: 'book', files: ['GenBasR.ttf', 'GenBasB.ttf', 'GenBasI.ttf', 'GenBasBI.ttf'] },
  mono: { name: 'Liberation Mono', hint: 'like Courier New', files: styles('LiberationMono') },
  'dejavu-mono': { name: 'DejaVu Sans Mono', hint: 'code', files: styles('DejaVuSansMono', '', 'Oblique') },
  caveat: { name: 'Caveat', hint: 'handwriting', files: upright('Caveat'), own: true },
  dancing: { name: 'Dancing Script', hint: 'handwriting', files: upright('DancingScript'), own: true },
};
/** Handwriting for typed signatures, all in resources/fonts. */
export const SIGNATURE_FONTS: Record<string, { name: string; file: string }> = {
  'great-vibes': { name: 'Great Vibes', file: 'GreatVibes-Regular.ttf' }, dancing: { name: 'Dancing Script', file: 'DancingScript-Regular.ttf' },
  sacramento: { name: 'Sacramento', file: 'Sacramento-Regular.ttf' }, caveat: { name: 'Caveat', file: 'Caveat-Regular.ttf' },
};
export const fontFile = (font: string, bold: boolean, italic: boolean): string => FONTS[font].files[(bold ? 1 : 0) + (italic ? 2 : 0)];
export const hasItalic = (font: string): boolean => FONTS[font].files[0] !== FONTS[font].files[2];

export interface Box { x: number; y: number; width: number; height: number }
export function boxOf(points: Point[]): Box {
  let [x0, y0, x1, y1] = [Infinity, Infinity, -Infinity, -Infinity];
  for (const [x, y] of points) { x0 = Math.min(x0, x); y0 = Math.min(y0, y); x1 = Math.max(x1, x); y1 = Math.max(y1, y); }
  return { x: x0, y: y0, width: x1 - x0, height: y1 - y0 };
}

const at = (x: number, y: number) => `${+x.toFixed(2)} ${+y.toFixed(2)}`;

/** SVG path of a drawing. Pen strokes are smoothed; other shapes use their first and last point. */
export function drawPath(shape: DrawShape, points: Point[], width: number): string {
  const [a, b] = [points[0], points.at(-1)!];
  switch (shape) {
    case 'pen': case 'highlighter': {
      if (points.length < 2) return `M${at(...a)}L${at(a[0] + 0.01, a[1])}`;
      let d = `M${at(...a)}`;
      for (let i = 1; i < points.length - 1; i++) d += `Q${at(...points[i])} ${at((points[i][0] + points[i + 1][0]) / 2, (points[i][1] + points[i + 1][1]) / 2)}`;
      return `${d}L${at(...b)}`;
    }
    case 'line': return `M${at(...a)}L${at(...b)}`;
    case 'arrow': {
      const angle = Math.atan2(b[1] - a[1], b[0] - a[0]);
      const size = Math.min(6 + width * 3, Math.hypot(b[0] - a[0], b[1] - a[1]));
      const side = (turn: number) => at(b[0] - size * Math.cos(angle + turn), b[1] - size * Math.sin(angle + turn));
      return `M${at(...a)}L${at(...b)}M${side(0.5)}L${at(...b)}L${side(-0.5)}`;
    }
    case 'rectangle': return `M${at(...a)}L${at(b[0], a[1])}L${at(...b)}L${at(a[0], b[1])}Z`;
    case 'ellipse': {
      const { x, y, width: w, height: h } = boxOf([a, b]);
      const [cx, cy, kx, ky] = [x + w / 2, y + h / 2, w * 0.27614, h * 0.27614];
      return `M${at(x, cy)}C${at(x, cy - ky)} ${at(cx - kx, y)} ${at(cx, y)}C${at(cx + kx, y)} ${at(x + w, cy - ky)} ${at(x + w, cy)}`
        + `C${at(x + w, cy + ky)} ${at(cx + kx, y + h)} ${at(cx, y + h)}C${at(cx - kx, y + h)} ${at(x, cy + ky)} ${at(x, cy)}Z`;
    }
  }
}
