import type { TextRun, TextStyle } from '../../../../shared/contracts';

/** Styled text as a list of runs. There is always at least one run, which carries the style of empty text. */
export const textOf = (runs: TextRun[]): string => runs.map((r) => r.text).join('');
export const styleOf = ({ font, size, bold, italic, color }: TextStyle): TextStyle => ({ font, size, bold, italic, color });
const same = (a: TextStyle, b: TextStyle) => a.font === b.font && a.size === b.size && a.bold === b.bold && a.italic === b.italic && a.color === b.color;

function tidy(runs: TextRun[]): TextRun[] {
  const out: TextRun[] = [];
  for (const r of runs) {
    if (!r.text) continue;
    const last = out.at(-1);
    if (last && same(last, r)) out[out.length - 1] = { ...last, text: last.text + r.text }; else out.push(r);
  }
  return out.length ? out : [{ ...runs[0], text: '' }];
}
export function slice(runs: TextRun[], from: number, to: number): TextRun[] {
  let at = 0;
  return runs.flatMap((r) => { const text = r.text.slice(Math.max(0, from - at), Math.max(0, to - at)); at += r.text.length; return text ? [{ ...r, text }] : []; });
}
/** Style that text typed at a position takes on: that of the character before it. */
export function styleAt(runs: TextRun[], at: number): TextStyle {
  return styleOf(slice(runs, Math.max(0, at - 1), Math.max(1, at))[0] ?? runs[0]);
}
export function replace(runs: TextRun[], from: number, to: number, text: string, style: TextStyle): TextRun[] {
  return tidy([...slice(runs, 0, from), { ...style, text }, ...slice(runs, to, Infinity)]);
}
export function restyle(runs: TextRun[], from: number, to: number, patch: Partial<TextStyle>): TextRun[] {
  return tidy([...slice(runs, 0, from), ...slice(runs, from, to).map((r) => ({ ...r, ...patch })), ...slice(runs, to, Infinity)]);
}
