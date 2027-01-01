import { describe, expect, it } from 'vitest';
import { DEFAULT_SETTINGS, MAX_SIGNATURES } from '../../shared/contracts';
import { sanitizeSettings, sanitizeSignatures } from '../../shared/sanitize';

describe('saved settings and signatures', () => {
  it('replaces settings that make no sense, and keeps the others', () => {
    expect(sanitizeSettings(null)).toEqual(DEFAULT_SETTINGS);
    expect(sanitizeSettings({ theme: 'dark', dpi: 9999, imageQuality: '80', showRecents: false, extra: 1 })).toEqual({ ...DEFAULT_SETTINGS, theme: 'dark', showRecents: false });
  });
  it('keeps good signatures and drops everything else', () => {
    const ink = { id: 'a', kind: 'ink', color: '#1b1b26', width: 300, height: 120, path: 'M0 0L10.5 -4Q1 2 3 4Z' };
    expect(sanitizeSignatures([ink])).toEqual([ink]);
    const bad = [null, 7, { ...ink, id: 1 }, { ...ink, color: 'red;x' }, { ...ink, width: 0 }, { ...ink, height: Infinity }, { ...ink, path: 'M0 0"/><script>' }, { ...ink, kind: 'other' }, { ...ink, kind: 'picture', image: 'https://example.com/a.png' }];
    expect(sanitizeSignatures([...bad, ink])).toEqual([ink]);
    expect(sanitizeSignatures('nothing')).toEqual([]); expect(sanitizeSignatures(Array(50).fill(ink))).toHaveLength(MAX_SIGNATURES);
  });
});
