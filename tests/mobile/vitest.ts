/** Just enough of Vitest to run the engine's own tests inside a browser. */
type Work = () => unknown;
interface Suite { name: string; tests: { name: string; work: Work }[]; before: Work[]; after: Work[]; suites: Suite[] }
const suite = (name: string): Suite => ({ name, tests: [], before: [], after: [], suites: [] });
const root = suite('');
let current = root;

export function describe(name: string, define: () => void): void {
  const parent = current;
  parent.suites.push((current = suite(name)));
  define();
  current = parent;
}
const add = (name: string, work: Work) => void current.tests.push({ name, work });
export const it = Object.assign(add, {
  each: (rows: readonly unknown[]) => (name: string, work: (...args: never[]) => unknown) => {
    for (const row of rows) { const args = Array.isArray(row) ? row : [row]; let i = 0; add(name.replace(/%[sdijo]/g, () => String(args[i++])).replace(/\$(\w+)/g, (_, k: string) => String((row as Record<string, unknown>)[k])), () => work(...(args as never[]))); }
  },
});
export const test = it;
export const beforeAll = (work: Work) => void current.before.push(work);
export const afterAll = (work: Work) => void current.after.push(work);

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null;
const list = (v: unknown): v is ArrayLike<unknown> => Array.isArray(v) || ArrayBuffer.isView(v);
function same(a: unknown, b: unknown, partly = false): boolean {
  if (Object.is(a, b)) return true;
  if (list(a) && list(b)) return a.length === b.length && Array.from(a).every((v, i) => same(v, b[i], partly));
  if (!isObject(a) || !isObject(b) || list(a) || list(b)) return false;
  const keys = new Set([...(partly ? [] : Object.keys(a)), ...Object.keys(b)]);
  return [...keys].every((k) => same(a[k], b[k], partly));
}
const show = (v: unknown) => { try { return (v instanceof Error ? String(v) : JSON.stringify(v) ?? String(v)).slice(0, 400); } catch { return String(v); } };
const matches = (e: unknown, want?: string | RegExp) => want === undefined || (want instanceof RegExp ? want.test(String((e as Error).message)) : String((e as Error).message).includes(want));

function matchers(value: unknown, note: string | undefined, not: boolean) {
  const check = (ok: boolean, what: string) => { if (ok === not) throw new Error(`${note ? `${note}: ` : ''}expected ${show(value)} ${not ? 'not ' : ''}${what}`); };
  const n = value as number;
  return {
    toBe: (w: unknown) => check(Object.is(value, w), `to be ${show(w)}`),
    toEqual: (w: unknown) => check(same(value, w), `to equal ${show(w)}`),
    toMatchObject: (w: unknown) => check(same(value, w, true), `to match ${show(w)}`),
    toBeCloseTo: (w: number, digits = 2) => check(Math.abs(n - w) < 10 ** -digits / 2, `to be close to ${w}`),
    toBeGreaterThan: (w: number) => check(n > w, `to be over ${w}`), toBeGreaterThanOrEqual: (w: number) => check(n >= w, `to be at least ${w}`),
    toBeLessThan: (w: number) => check(n < w, `to be under ${w}`), toBeLessThanOrEqual: (w: number) => check(n <= w, `to be at most ${w}`),
    toBeTruthy: () => check(!!value, 'to be truthy'), toBeUndefined: () => check(value === undefined, 'to be undefined'),
    toBeInstanceOf: (w: new (...a: never[]) => unknown) => check(value instanceof w, `to be a ${w.name}`),
    toHaveLength: (w: number) => check((value as ArrayLike<unknown>).length === w, `to have length ${w}`),
    toContain: (w: unknown) => check(typeof value === 'string' ? value.includes(String(w)) : Array.from(value as ArrayLike<unknown>).includes(w), `to contain ${show(w)}`),
    toMatch: (w: string | RegExp) => check(typeof w === 'string' ? String(value).includes(w) : w.test(String(value)), `to match ${w}`),
    toThrow: (w?: string | RegExp) => { let ok = false; try { (value as Work)(); } catch (e) { ok = matches(e, w); } check(ok, `to throw ${w ?? ''}`); },
  };
}
export function expect(value: unknown, note?: string) {
  const failed = () => (value as Promise<unknown>).then((v) => { throw new Error(`expected a failure, got ${show(v)}`); }, (e: unknown) => e);
  return {
    ...matchers(value, note, false), not: matchers(value, note, true),
    rejects: {
      toThrow: async (w?: string | RegExp) => { const e = await failed(); if (!matches(e, w)) throw new Error(`expected a failure with ${w}, got ${show(e)}`); },
      toMatchObject: async (w: unknown) => { const e = await failed(); if (!same(e, w, true)) throw new Error(`expected a failure like ${show(w)}, got ${show(e)}`); },
    },
  };
}

export interface Result { name: string; error?: string; ms: number }
export async function runAll(report: (r: Result) => void, s = root, path = ''): Promise<void> {
  const name = path && s.name ? `${path} > ${s.name}` : path || s.name;
  let blocked: unknown;
  for (const w of s.before) try { await w(); } catch (e) { blocked = e; }
  for (const t of s.tests) {
    const start = performance.now();
    let error: string | undefined;
    try { if (blocked) throw blocked; await t.work(); } catch (e) { error = `${e instanceof Error ? e.stack : String(e)}${e instanceof Error && e.cause ? `\ncaused by ${e.cause instanceof Error ? e.cause.stack : show(e.cause)}` : ''}`; }
    report({ name: `${name} > ${t.name}`, error, ms: Math.round(performance.now() - start) });
  }
  for (const child of s.suites) await runAll(report, child, name);
  for (const w of s.after) await w();
}
