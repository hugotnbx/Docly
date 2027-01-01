import { FONTS, SIGNATURE_FONTS } from '../../../../shared/annotation-shapes';
import type { TextRun, TextStyle } from '../../../../shared/contracts';

export const family = (font: string) => `Docly ${font}`;

/** Handwriting for typed signatures. */
export const loadHandwriting = () => Promise.all(Object.entries(SIGNATURE_FONTS).map(([id, f]) => { const name = `Docly signature ${id}`; if (!faces.has(name)) { const face = new FontFace(name, `url(/fonts/${f.file})`); document.fonts.add(face); faces.set(name, face.load().catch(() => {})); } return faces.get(name); }));

const faces = new Map<string, Promise<unknown>>();
function face(font: string, style: number): Promise<unknown> {
  const key = `${font} ${style}`;
  if (!faces.has(key)) {
    // One set of line metrics for all fonts and systems. The engine places baselines with the same numbers.
    const f = new FontFace(family(font), `url(/fonts/${FONTS[font].files[style]})`, { weight: style & 1 ? '700' : '400', style: style & 2 ? 'italic' : 'normal', ascentOverride: '93%', descentOverride: '27%', lineGapOverride: '0%' });
    document.fonts.add(f);
    faces.set(key, f.load().catch(() => {}));
  }
  return faces.get(key)!;
}
/** Text is measured with these files, so they are loaded before a font is used. */
export const loadFont = (font: string) => Promise.all([0, 1, 2, 3].map((s) => face(font, s)));
export const loadSamples = () => Promise.all(Object.keys(FONTS).map((f) => face(f, 0)));

const context = document.createElement('canvas').getContext('2d')!;
const widths = new Map<string, Map<string, number>>();
/** Width of a character as the PDF will show it: without kerning or ligatures. */
function advance(r: TextStyle, char: string): number {
  const key = `${r.italic ? 'italic ' : ''}${r.bold ? 'bold ' : ''}100px "${family(r.font)}"`;
  let known = widths.get(key);
  if (!known) widths.set(key, (known = new Map()));
  let w = known.get(char);
  if (w === undefined) { context.font = key; known.set(char, (w = context.measureText(char).width / 100)); }
  return w * r.size;
}
export const measure = (r: TextRun): number => [...r.text].reduce((n, c) => n + advance(r, c), 0);

interface Glyph { char: string; run: TextRun; width: number }
/** Breaks text into lines, at `width` or only where the user pressed Enter (0). */
export function layout(runs: TextRun[], width: number): TextRun[][] {
  const glyphs = runs.flatMap((run) => [...run.text.replaceAll('\t', '    ')].map((char): Glyph => ({ char, run, width: advance(run, char) })));
  const lines: TextRun[][] = [];
  let line: Glyph[] = [], used = 0, last = runs[0];
  const flush = (trim: boolean) => {
    const out: TextRun[] = [];
    let from: TextRun | undefined;
    if (trim) while (line.length && !line.at(-1)!.char.trim()) line.pop();
    for (const g of line) { if (g.run === from) out.at(-1)!.text += g.char; else out.push({ ...g.run, text: g.char }); from = last = g.run; }
    lines.push(out.length ? out : [{ ...last, text: '' }]);
    line = []; used = 0;
  };
  const add = (g: Glyph) => { line.push(g); used += g.width; };
  for (let i = 0; i < glyphs.length; ) {
    if (glyphs[i].char === '\n') { last = glyphs[i++].run; flush(false); continue; }
    const space = !glyphs[i].char.trim();
    let j = i;
    while (j < glyphs.length && glyphs[j].char !== '\n' && !glyphs[j].char.trim() === space) j++;
    const word = glyphs.slice(i, j), size = word.reduce((n, g) => n + g.width, 0);
    i = j;
    // Spaces may hang over the edge; a word that does not fit starts a new line, and is cut if it is wider than a whole line.
    if (width && !space && used + size > width + 0.01) {
      if (line.some((g) => g.char.trim())) flush(true);
      for (const g of word) { if (line.length && used + g.width > width + 0.01) flush(false); add(g); }
    } else word.forEach(add);
  }
  flush(false);
  return lines;
}
