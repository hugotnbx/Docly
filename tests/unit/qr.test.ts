import { describe, expect, it } from 'vitest';
import type { QrContent } from '../../shared/contracts';
import { colorProblem, emptyContent, qrMatrix, qrPath, qrProblem, qrSummary, qrText } from '../../shared/qr';
import { sanitizeQrCodes } from '../../shared/sanitize';

describe('what a QR code says', () => {
  it.each<[string, string]>([['example.com', 'https://example.com'], [' https://a.be/x?y=1#z ', 'https://a.be/x?y=1#z'], ['http://192.168.1.1', 'http://192.168.1.1'], ['mailto:a@b.be', 'mailto:a@b.be'], ['localhost:8080', 'https://localhost:8080'], ['a.be/my file.pdf', 'https://a.be/my%20file.pdf']])('link %s becomes %s', (url, text) => {
    expect(qrText({ kind: 'link', url })).toBe(text); expect(qrProblem({ kind: 'link', url })).toBe(undefined);
  });
  it('writes Wi-Fi networks with special characters, without a password and hidden', () => {
    expect(qrText({ kind: 'wifi', network: 'Café; "5G"', password: 'a\\b:c,d', security: 'WPA', hidden: false })).toBe('WIFI:T:WPA;S:Café\\; \\"5G\\";P:a\\\\b\\:c\\,d;;');
    expect(qrText({ kind: 'wifi', network: 'Guests', password: 'old', security: 'nopass', hidden: true })).toBe('WIFI:T:nopass;S:Guests;H:true;;');
  });
  it('writes contacts, e-mails and phone numbers', () => {
    expect(qrText({ kind: 'contact', firstName: 'Zoé', lastName: 'Martin; Smith', company: '', phone: '+32 (0)2 / 123', email: 'z@m.be', website: 'm.be' }).split('\r\n')).toEqual(['BEGIN:VCARD', 'VERSION:3.0', 'N:Martin\\; Smith;Zoé;;;', 'FN:Zoé Martin\\; Smith', 'TEL;TYPE=CELL:+3202123', 'EMAIL:z@m.be', 'URL:https://m.be', 'END:VCARD']);
    expect(qrText({ kind: 'email', to: 'a@b.be', subject: 'Hello & bye', message: '1\n2' })).toBe('mailto:a@b.be?subject=Hello%20%26%20bye&body=1%0D%0A2'); expect(qrText({ kind: 'email', to: 'a@b.be', subject: '', message: '' })).toBe('mailto:a@b.be');
    expect(qrText({ kind: 'phone', number: '+32 2 123.45' })).toBe('tel:+32212345');
  });
  it('says what is missing', () => {
    for (const kind of ['link', 'text', 'wifi', 'contact', 'email', 'phone']) expect(qrProblem(emptyContent(kind)!), kind).toBeTruthy();
    for (const c of [{ kind: 'link', url: 'example' }, { kind: 'link', url: 'two words.com' }, { kind: 'email', to: 'nobody', subject: '', message: '' }, { kind: 'wifi', network: 'x', password: '', security: 'WPA', hidden: false }] satisfies QrContent[]) expect(qrProblem(c), JSON.stringify(c)).toBeTruthy();
    expect(qrSummary({ kind: 'wifi', network: 'Home', password: 'secret', security: 'WPA', hidden: false })).toBe('Home');
  });
  it('warns about colours that phones cannot tell apart', () => { expect(colorProblem('#000000', '#ffffff')).toBe(undefined); expect(colorProblem('#1a3a9c', '#fff3d6')).toBe(undefined); expect(colorProblem('#ffffff', '#000000')).toContain('darker'); expect(colorProblem('#888888', '#aaaaaa')).toContain('similar'); });
  it('refuses more text than a code can hold, and leaves room for a logo', () => {
    expect(qrMatrix('x'.repeat(2900))!.size).toBe(177); expect(qrMatrix('x'.repeat(3000))).toBe(undefined); expect(qrMatrix('x'.repeat(1300), true)).toBe(undefined);
    const m = qrMatrix('https://example.com', true)!, from = (m.size - m.hole) / 2; expect(Number.isInteger(from)).toBe(true);
    for (let y = 0; y < m.hole; y++) for (let x = 0; x < m.hole; x++) expect(m.rows[from + y][from + x]).toBe(false);
    expect((qrPath(m).match(/h(\d+)v1/g) ?? []).reduce((n, s) => n + Number(s.slice(1, -2)), 0)).toBe(m.rows.flat().filter(Boolean).length);
  });
});
describe('saved QR codes', () => {
  const good = { id: 'a', name: 'A', content: { kind: 'link', url: 'https://a.be' }, design: { dark: '#112233', light: '#ffffff', logo: 'data:image/png;base64,AAAA' }, createdAt: 1, changedAt: 2 };
  it('keeps good ones as they are', () => { expect(sanitizeQrCodes([good])).toEqual([good]); });
  it('repairs or drops damaged ones', () => {
    for (const x of [undefined, null, 'x', {}, [null], [{}], [{ ...good, id: 7 }], [{ ...good, content: { kind: 'constructor' } }], [{ ...good, content: null }]]) expect(sanitizeQrCodes(x)).toEqual([]);
    const [q] = sanitizeQrCodes([{ ...good, name: 5, design: { dark: 'url(x)', logo: 'https://evil.example/x.png' }, content: { kind: 'wifi', network: 'N', password: 3, security: 'x', extra: 1 }, createdAt: 'x' }]);
    expect(q).toEqual({ id: 'a', name: '', content: { kind: 'wifi', network: 'N', password: '', security: 'WPA', hidden: false }, design: { dark: '#000000', light: '#ffffff' }, createdAt: 0, changedAt: 2 });
  });
});
