import type { Char, PageImage, Rule } from '../tools/pdfium';

/** Rebuilds document structure from positioned characters. Pure functions: no PDF or DOCX types. */
export interface Run { text: string; font: string; size: number; bold: boolean; italic: boolean; color: string }
export interface Line { runs: Run[]; x: number; right: number; baseline: number; top: number; bottom: number; size: number; text: string }
/** Where text after a tab starts, or ends when `right`, measured from the left margin. */
export interface TabStop { at: number; right: boolean }
export type Align = 'left' | 'center' | 'right' | 'justify';
export interface Paragraph { kind: 'paragraph'; runs: Run[]; align: Align; indent: number; bullet: boolean; heading: 0 | 1 | 2 | 3; spaceBefore: number; top: number; size: number; tabs: TabStop[] }
export interface Table { kind: 'table'; top: number; columns: number[]; rows: Paragraph[][][] }
export interface Picture { kind: 'picture'; top: number; image: PageImage }
export type Block = Paragraph | Table | Picture;
export interface PageInput { width: number; height: number; chars: Char[]; rules: Rule[]; images: PageImage[] }

// The private-use characters are how Word's Symbol and Wingdings bullets appear in PDFs.
const BULLET = /^[•▪■●◦‣·∙\uf0b7\uf0a7\uf0d8\uf0fc\uf076]\s*/;
const sameStyle = (a: Run, b: Char) => a.font === b.font && Math.abs(a.size - b.size) < 0.6 && a.bold === b.bold && a.italic === b.italic && a.color === b.color;
const isSpace = (s: string) => /^\s*$/.test(s);

/** Groups characters into line segments. Wide horizontal gaps start a new segment. */
export function buildLines(chars: Char[]): Line[] {
  const visible = chars.filter((c) => !isSpace(c.text));
  const rows: { baseline: number; size: number; chars: Char[] }[] = [];
  for (const c of [...visible].sort((a, b) => a.baseline - b.baseline)) {
    let row: (typeof rows)[number] | undefined;
    for (let i = rows.length - 1; i >= 0 && i >= rows.length - 4; i--) {
      if (Math.abs(rows[i].baseline - c.baseline) <= Math.max(rows[i].size, c.size) * 0.3) { row = rows[i]; break; }
    }
    if (!row) rows.push((row = { baseline: c.baseline, size: c.size, chars: [] }));
    row.chars.push(c);
    if (c.size > row.size) { row.size = c.size; row.baseline = c.baseline; }
  }
  const spaces = chars.filter((c) => isSpace(c.text) && !c.generated);
  const lines: Line[] = [];
  for (const row of rows) {
    const sorted = row.chars.sort((a, b) => a.x - b.x);
    let current: Char[] = [];
    const flush = () => { if (current.length) lines.push(makeLine(current, spaces)); current = []; };
    for (const c of sorted) {
      const prev = current.at(-1);
      if (prev && c.x - (prev.x + prev.w) > Math.max(prev.size, c.size) * 1.6) flush();
      current.push(c);
    }
    flush();
  }
  return lines;
}

function makeLine(chars: Char[], spaces: Char[]): Line {
  const runs: Run[] = [];
  const size = mode(chars.map((c) => c.size));
  const [first, last] = [chars[0], chars.at(-1)!];
  const near = spaces.filter((s) => Math.abs(s.baseline - first.baseline) < size * 0.4 && s.x >= first.x && s.x <= last.x + last.w);
  for (const [i, c] of chars.entries()) {
    const prev = chars[i - 1];
    const gap = prev ? c.x - (prev.x + prev.w) : 0;
    const spaced = prev && (gap > size * 0.16 || near.some((s) => s.x + s.w / 2 > prev.x + prev.w * 0.6 && s.x + s.w / 2 < c.x + c.w * 0.4));
    let run = runs.at(-1);
    if (!run || !sameStyle(run, c)) {
      if (run && spaced) run.text += ' ';
      runs.push((run = { text: '', font: c.font, size: c.size, bold: c.bold, italic: c.italic, color: c.color }));
    } else if (spaced) run.text += ' ';
    run.text += c.text;
  }
  return {
    runs, size, x: first.x, right: last.x + last.w, baseline: chars.reduce((m, c) => Math.max(m, c.baseline), 0),
    top: Math.min(...chars.map((c) => c.y)), bottom: Math.max(...chars.map((c) => c.y + c.h)), text: runs.map((r) => r.text).join(''),
  };
}

function mode(values: number[]): number {
  const count = new Map<number, number>();
  for (const v of values) { const k = Math.round(v * 2) / 2; count.set(k, (count.get(k) ?? 0) + 1); }
  let best = values[0] ?? 11, n = 0;
  for (const [k, c] of count) if (c > n) { best = k; n = c; }
  return best;
}

export interface Grid { xs: number[]; ys: number[] }

/** Finds ruled tables: connected groups of horizontal and vertical lines forming a grid of at least two cells. */
export function findGrids(rules: Rule[]): Grid[] {
  const T = 3;
  const parent = rules.map((_, i) => i);
  const root = (i: number): number => (parent[i] === i ? i : (parent[i] = root(parent[i])));
  const touch = (a: Rule, b: Rule) => a.x1 - T <= b.x2 && b.x1 - T <= a.x2 && a.y1 - T <= b.y2 && b.y1 - T <= a.y2;
  for (let i = 0; i < rules.length; i++) for (let j = i + 1; j < rules.length; j++) if (touch(rules[i], rules[j])) parent[root(i)] = root(j);
  const groups = new Map<number, Rule[]>();
  rules.forEach((r, i) => groups.set(root(i), [...(groups.get(root(i)) ?? []), r]));
  const cluster = (v: number[]) => v.sort((a, b) => a - b).reduce<number[]>((out, x) => { if (!out.length || x - out.at(-1)! > 4) out.push(x); return out; }, []);
  const grids: Grid[] = [];
  for (const g of groups.values()) {
    const xs = cluster(g.filter((r) => r.x1 === r.x2).map((r) => r.x1));
    const ys = cluster(g.filter((r) => r.y1 === r.y2).map((r) => r.y1));
    if (xs.length >= 2 && ys.length >= 2 && (xs.length - 1) * (ys.length - 1) >= 2) grids.push({ xs, ys });
  }
  return grids.sort((a, b) => a.ys[0] - b.ys[0]);
}

/** Orders segments the way people read them, splitting side-by-side columns. */
export function readingOrder(lines: Line[], depth = 0): Line[][] {
  const sorted = [...lines].sort((a, b) => a.baseline - b.baseline || a.x - b.x);
  if (sorted.length < 6 || depth > 3) return [sorted];
  const left = Math.min(...sorted.map((l) => l.x));
  const right = Math.max(...sorted.map((l) => l.right));
  let best: { x: number; crossing: number } | undefined;
  for (let x = left + (right - left) * 0.2; x < left + (right - left) * 0.8; x += 3) {
    const crossing = sorted.filter((l) => l.x < x + 5 && l.right > x - 5).length;
    if (!best || crossing < best.crossing) best = { x, crossing };
  }
  if (!best || best.crossing > sorted.length * 0.3) return [sorted];
  const { x } = best;
  const side = (l: Line) => (l.right <= x ? 0 : l.x >= x ? 1 : 2);
  const sides = [0, 1].map((s) => sorted.filter((l) => side(l) === s));
  // Columns hold running text; short aligned fragments are more likely a borderless table.
  const wide = (ls: Line[]) => ls.filter((l) => l.right - l.x > (right - left) * 0.25).length >= Math.max(2, ls.length * 0.5);
  if (sides.some((s) => s.length < 3) || !sides.every(wide)) return [sorted];
  const out: Line[][] = [];
  let band: Line[] = [];
  const flush = () => {
    for (const s of [0, 1]) { const col = band.filter((l) => side(l) === s); if (col.length) out.push(...readingOrder(col, depth + 1)); }
    band = [];
  };
  for (const l of sorted) {
    if (side(l) === 2) { flush(); const last = out.at(-1); if (last && last.every((p) => side(p) === 2)) last.push(l); else out.push([l]); } else band.push(l);
  }
  flush();
  return out;
}

/** Joins the lines of one column into paragraphs. */
export function buildParagraphs(lines: Line[], page: { left: number; right: number }, headings: number[], bodySize: number): Paragraph[] {
  // Pieces that share a row are joined with tabs.
  const rows: (Line & { tabbed: boolean; tabs: TabStop[] })[] = [];
  for (const l of lines) {
    const prev = rows.at(-1);
    if (prev && Math.abs(prev.baseline - l.baseline) < l.size * 0.35 && l.x > prev.right) {
      prev.runs = [...prev.runs, { ...l.runs[0], text: '\t' }, ...l.runs];
      // Figures line up on their right edge, so columns of numbers stay columns.
      const right = /^[\d\s.,%+\-−()€$£]*\d[\d\s.,%+\-−()€$£]*$/.test(l.text);
      prev.tabs.push({ at: (right ? l.right : l.x) - page.left, right });
      prev.right = l.right; prev.text += `\t${l.text}`; prev.tabbed = true; prev.bottom = Math.max(prev.bottom, l.bottom);
    } else rows.push({ ...l, tabbed: false, tabs: [] });
  }
  const pitches = rows.slice(1).map((r, i) => (r.baseline - rows[i].baseline) / Math.max(r.size, rows[i].size)).filter((p) => p > 0.8 && p < 2.2).sort((a, b) => a - b);
  const pitch = pitches.length ? pitches[Math.floor(pitches.length * 0.35)] : 1.2;
  const colLeft = Math.min(...rows.map((r) => r.x));
  const colRight = Math.max(...rows.map((r) => r.right));
  const groups: (typeof rows)[] = [];
  for (const r of rows) {
    const g = groups.at(-1);
    const prev = g?.at(-1);
    if (prev && g) {
      const gap = r.baseline - prev.baseline;
      const joins = !r.tabbed && !prev.tabbed && gap > 0 && gap < Math.max(prev.size, r.size) * pitch * 1.25
        && Math.abs(prev.size - r.size) < 1 && !BULLET.test(r.text) && !/^(\d{1,3}|[a-z])[.)]\s/i.test(r.text)
        && prev.runs.every((x) => x.bold) === r.runs.every((x) => x.bold)
        && !(r.x > g[0].x + r.size * 0.8 && r.x - prev.x > r.size * 0.8 && !BULLET.test(g[0].text) && Math.abs(center(r) - center(prev)) > 3)
        && !(prev.right < colRight - (colRight - colLeft) * 0.25 && /[.!?:;]$/.test(prev.text.trim()));
      if (joins) { g.push(r); continue; }
    }
    groups.push([r]);
  }
  return groups.map((g, gi) => {
    const runs: Run[] = [];
    for (const [i, line] of g.entries()) {
      for (const [ri, run] of line.runs.entries()) {
        const last = runs.at(-1);
        let text = run.text;
        if (i > 0 && ri === 0 && last) {
          if (last.text.endsWith('\u00ad')) last.text = last.text.slice(0, -1).replace(/-$/, '');
          else if (!/[-\s]$/.test(last.text)) text = ` ${text}`;
        }
        if (last && last.font === run.font && Math.abs(last.size - run.size) < 0.6 && last.bold === run.bold && last.italic === run.italic && last.color === run.color) last.text += text;
        else runs.push({ ...run, text });
      }
    }
    for (const r of runs) r.text = r.text.replace(/\u00ad/g, '');
    const text = runs.map((r) => r.text).join('');
    const bullet = BULLET.test(text);
    if (bullet) {
      let rest = BULLET.exec(text)![0].length;
      while (rest > 0 && runs.length) {
        const cut = Math.min(rest, runs[0].text.length);
        runs[0].text = runs[0].text.slice(cut);
        rest -= cut;
        if (!runs[0].text && runs.length > 1) runs.shift(); else if (!runs[0].text) break;
      }
      if (runs[0]) runs[0].text = runs[0].text.trimStart();
    }
    const size = g[0].size;
    const width = page.right - page.left;
    const inset = (l: Line) => [l.x - page.left, page.right - l.right];
    let align: Align = 'left';
    if (!g[0].tabbed && !bullet) {
      if (g.every((l) => { const [a, b] = inset(l); return Math.abs(a - b) < Math.max(6, width * 0.02) && a > width * 0.04; })) align = 'center';
      else if (g.every((l) => { const [a, b] = inset(l); return b < 4 && a > width * 0.3; })) align = 'right';
      else if (g.length >= 3 && g.slice(0, -1).every((l) => Math.abs(l.right - colRight) < 2) && new Set(g.slice(0, -1).map((l) => Math.round(l.right))).size <= 2) align = 'justify';
    }
    const level = headings.findIndex((h) => Math.abs(h - size) < 0.6);
    const prevBottom = gi ? groups[gi - 1].at(-1)! : undefined;
    const gap = prevBottom ? g[0].baseline - prevBottom.baseline - size * 1.2 : 0;
    return {
      kind: 'paragraph' as const, runs, align, bullet, top: g[0].top, size, tabs: g[0].tabs,
      heading: (level >= 0 && level < 3 && size > bodySize && text.length < 200 ? level + 1 : 0) as 0 | 1 | 2 | 3,
      indent: align === 'left' || align === 'justify' ? Math.max(0, Math.min(g[0].x, g[1]?.x ?? Infinity) - page.left) : 0,
      spaceBefore: Math.min(72, Math.max(0, gap)),
    };
  }).filter((p) => p.runs.some((r) => r.text.trim()));
}
const center = (l: Line) => (l.x + l.right) / 2;

/** Font sizes that stand out from the body text, largest first. */
export function headingSizes(pages: PageInput[]): { body: number; headings: number[] } {
  const count = new Map<number, number>();
  for (const p of pages) for (const c of p.chars) if (!isSpace(c.text)) { const k = Math.round(c.size * 2) / 2; count.set(k, (count.get(k) ?? 0) + 1); }
  const body = [...count].sort((a, b) => b[1] - a[1])[0]?.[0] ?? 11;
  return { body, headings: [...count.keys()].filter((s) => s >= body * 1.18).sort((a, b) => b - a).slice(0, 3) };
}

export function analysePage(page: PageInput, fonts: { body: number; headings: number[] }): { blocks: Block[]; margins: { left: number; right: number; top: number; bottom: number } } {
  const grids = findGrids(page.rules);
  const cellOf = (c: { x: number; w: number; y: number; h: number }) => {
    const cx = c.x + c.w / 2, cy = c.y + c.h / 2;
    for (const [g, grid] of grids.entries()) {
      if (cx < grid.xs[0] || cx > grid.xs.at(-1)! || cy < grid.ys[0] || cy > grid.ys.at(-1)!) continue;
      return { g, col: grid.xs.findLastIndex((x) => x <= cx), row: grid.ys.findLastIndex((y) => y <= cy) };
    }
    return undefined;
  };
  const free: Char[] = [];
  const cells = grids.map((g) => Array.from({ length: g.ys.length - 1 }, () => Array.from({ length: g.xs.length - 1 }, () => [] as Char[])));
  for (const c of page.chars) {
    const at = cellOf(c);
    const cell = at && cells[at.g][at.row]?.[at.col];
    if (cell) cell.push(c); else free.push(c);
  }
  const lines = buildLines(free);
  const xs = [...lines.map((l) => l.x), ...grids.map((g) => g.xs[0])];
  const rights = [...lines.map((l) => l.right), ...grids.map((g) => g.xs.at(-1)!)];
  const left = xs.length ? Math.max(18, Math.min(...xs)) : 56;
  const right = rights.length ? Math.min(page.width - 18, Math.max(...rights, page.width - left - 1)) : page.width - 56;
  const tops = [...lines.map((l) => l.top), ...grids.map((g) => g.ys[0]), ...page.images.map((i) => i.y)];
  const blocks: Block[] = [];
  const inOrder: Block[][] = readingOrder(lines).map((col) => buildParagraphs(col, { left, right }, fonts.headings, fonts.body));
  // Tables and pictures go before the first paragraph that starts below them.
  for (const col of inOrder) blocks.push(...col);
  const insert = (b: Block) => {
    const i = blocks.findIndex((x) => x.top > b.top);
    if (i < 0) blocks.push(b); else blocks.splice(i, 0, b);
  };
  grids.forEach((g, gi) => {
    if (!cells[gi].some((r) => r.some((c) => c.length))) return; // An empty frame or decoration.
    insert({
      kind: 'table', top: g.ys[0], columns: g.xs.slice(1).map((x, i) => x - g.xs[i]),
      rows: cells[gi].map((row) => row.map((chars, ci) => (chars.length ? buildParagraphs(buildLines(chars).sort((a, b) => a.baseline - b.baseline || a.x - b.x), { left: g.xs[ci] + 4, right: g.xs[ci + 1] - 4 }, [], fonts.body) : []))),
    });
  });
  for (const image of page.images) if (image.bitmap) insert({ kind: 'picture', top: image.y, image });
  return { blocks, margins: { left, right: page.width - right, top: Math.max(18, Math.min(72, ...tops)), bottom: 36 } };
}

const FAMILIES: [RegExp, string][] = [
  [/^times/i, 'Times New Roman'], [/^(arial|helvetica)/i, 'Arial'], [/^courier/i, 'Courier New'], [/^(segoeui)/i, 'Segoe UI'],
  [/^carlito/i, 'Calibri'], [/^caladea/i, 'Cambria'], [/^liberationsans/i, 'Arial'], [/^liberationserif/i, 'Times New Roman'], [/^liberationmono/i, 'Courier New'],
];
/** "ABCDEF+TimesNewRomanPS-BoldMT" becomes "Times New Roman". */
export function familyName(font: string): string {
  const base = font.replace(/^[A-Z]{6}\+/, '').replace(/[-,](?=[^-,]*$).*$/, '').replace(/(PS)?MT$/, '').trim();
  const compact = base.replace(/[\s_]/g, '');
  for (const [re, name] of FAMILIES) if (re.test(compact)) return name;
  return base.includes(' ') ? base : base.replace(/([a-z])([A-Z])/g, '$1 $2') || 'Calibri';
}
