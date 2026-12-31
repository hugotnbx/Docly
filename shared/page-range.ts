/** Page selections as people type them: "1-3, 7, 10-". Pages are 1-based. */
export class PageRangeError extends Error {}

export function parsePageRange(text: string | undefined, total: number): number[] {
  const source = (text ?? '').trim();
  if (!source) return Array.from({ length: total }, (_, i) => i + 1);
  const pages: number[] = [];
  for (const raw of source.split(/[,;]/)) {
    const part = raw.trim();
    if (!part) continue;
    const m = /^(\d+)?\s*(?:([-–])\s*(\d+)?)?$/.exec(part);
    if (!m || (!m[1] && !m[3])) throw new PageRangeError(`“${part}” is not a page or a page range.`);
    const from = m[1] ? Number(m[1]) : 1;
    const to = m[2] ? (m[3] ? Number(m[3]) : total) : from;
    for (const n of [from, to]) {
      if (n < 1 || n > total) {
        throw new PageRangeError(`Page ${n} does not exist: this document has ${total} page${total === 1 ? '' : 's'}.`);
      }
    }
    const step = from <= to ? 1 : -1;
    for (let p = from; p !== to + step; p += step) pages.push(p);
  }
  if (!pages.length) throw new PageRangeError('No pages are selected.');
  return pages;
}

/** Shortest text for a set of pages: [1,2,3,7] becomes "1-3, 7". */
export function formatPageRange(pages: number[]): string {
  const out: string[] = [];
  for (let i = 0; i < pages.length; ) {
    let j = i;
    while (j + 1 < pages.length && pages[j + 1] === pages[j] + 1) j++;
    out.push(i === j ? `${pages[i]}` : `${pages[i]}-${pages[j]}`);
    i = j + 1;
  }
  return out.join(', ');
}
