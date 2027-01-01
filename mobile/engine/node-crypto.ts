export const randomUUID = () => crypto.randomUUID();
export function randomBytes(n: number): Buffer {
  const out = Buffer.alloc(n);
  // The browser gives at most 64 KB at a time.
  for (let i = 0; i < n; i += 65_536) crypto.getRandomValues(out.subarray(i, Math.min(n, i + 65_536)));
  return out;
}
