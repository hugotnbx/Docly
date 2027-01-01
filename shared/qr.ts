/** QR codes: what they say, how they are checked, and their drawing. Used by the interface and by the engine. */
import { encode } from 'uqr';
import type { QrContent, QrKind } from './contracts';

const EMPTY: { [K in QrKind]: Extract<QrContent, { kind: K }> } = {
  link: { kind: 'link', url: '' }, text: { kind: 'text', text: '' },
  wifi: { kind: 'wifi', network: '', password: '', security: 'WPA', hidden: false },
  contact: { kind: 'contact', firstName: '', lastName: '', company: '', phone: '', email: '', website: '' },
  email: { kind: 'email', to: '', subject: '', message: '' }, phone: { kind: 'phone', number: '' },
};
export const emptyContent = (kind: unknown): QrContent | undefined => (typeof kind === 'string' && Object.hasOwn(EMPTY, kind) ? { ...EMPTY[kind as QrKind] } : undefined);
export const isColor = (v: unknown): v is string => typeof v === 'string' && /^#[0-9a-f]{6}$/i.test(v);

/** “example.com” is meant as a web address, but a phone only opens it as one with the beginning. */
export const fullUrl = (url: string) => { const u = url.trim().replace(/\s/g, '%20'); return !u || /^([a-z][a-z\d+.-]*:\/\/|(mailto|tel|sms|geo|bitcoin|magnet|data):)/i.test(u) ? u : `https://${u}`; };
const wifi = (s: string) => s.replace(/([\\;,":])/g, '\\$1');
const card = (s: string) => s.trim().replace(/([\\;,])/g, '\\$1').replace(/\r?\n/g, '\\n');
const dialled = (s: string) => s.replace(/[^\d+*#,;]/g, '');

/** The exact text in the code, in the forms that phones recognise. */
export function qrText(c: QrContent): string {
  switch (c.kind) {
    case 'link': return fullUrl(c.url);
    case 'text': return c.text;
    case 'wifi': return `WIFI:T:${c.security};S:${wifi(c.network)};${c.security === 'nopass' ? '' : `P:${wifi(c.password)};`}${c.hidden ? 'H:true;' : ''};`;
    case 'email': {
      const more = [['subject', c.subject], ['body', c.message]].filter(([, v]) => v.trim()).map(([k, v]) => `${k}=${encodeURIComponent(v.replace(/\r?\n/g, '\r\n'))}`).join('&');
      return `mailto:${c.to.trim()}${more ? `?${more}` : ''}`;
    }
    case 'phone': return `tel:${dialled(c.number)}`;
    case 'contact': {
      const full = [c.firstName, c.lastName].map((s) => s.trim()).filter(Boolean).join(' ') || c.company;
      const lines = [['ORG', card(c.company)], ['TEL;TYPE=CELL', dialled(c.phone)], ['EMAIL', card(c.email)], ['URL', fullUrl(c.website)]].filter(([, v]) => v).map(([k, v]) => `${k}:${v}`);
      return ['BEGIN:VCARD', 'VERSION:3.0', `N:${card(c.lastName)};${card(c.firstName)};;;`, `FN:${card(full)}`, ...lines, 'END:VCARD'].join('\r\n');
    }
  }
}

const isEmail = (s: string) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(s.trim());
/** What still has to be filled in or corrected, or undefined when the code can be made. */
export function qrProblem(c: QrContent): string | undefined {
  switch (c.kind) {
    case 'link': {
      if (!c.url.trim()) return 'Enter a link.';
      try { const u = new URL(fullUrl(c.url)); if (/^https?:$/.test(u.protocol) && (!/\.|^localhost$|^\[/.test(u.hostname) || u.hostname.includes('%'))) return 'This does not look like a complete web address.'; } catch { return 'This does not look like a complete web address.'; }
      return undefined;
    }
    case 'text': return c.text.trim() ? undefined : 'Enter some text.';
    case 'wifi': return !c.network ? 'Enter the name of the network.' : c.security !== 'nopass' && !c.password ? 'Enter the password of the network, or choose “No password”.' : undefined;
    case 'email': return !c.to.trim() ? 'Enter an e-mail address.' : isEmail(c.to) ? undefined : 'This does not look like an e-mail address.';
    case 'phone': return /\d/.test(c.number) ? undefined : 'Enter a phone number.';
    case 'contact': return ![c.firstName, c.lastName, c.company].some((s) => s.trim()) ? 'Enter a name or a company.' : c.email.trim() && !isEmail(c.email) ? 'This does not look like an e-mail address.' : undefined;
  }
}
/** A short description, and the name of a code that the user did not name. Never shows a password. */
export function qrSummary(c: QrContent): string {
  const text = c.kind === 'link' ? c.url : c.kind === 'text' ? c.text : c.kind === 'wifi' ? c.network : c.kind === 'email' ? c.to : c.kind === 'phone' ? c.number : [c.firstName, c.lastName].filter((s) => s.trim()).join(' ') || c.company;
  return text.trim().replace(/\s+/g, ' ').slice(0, 120);
}

/** Empty modules around the code. Scanners need them to find it. */
export const QUIET = 4;
/** `hole` modules in the middle are left free for the logo. */
export interface QrMatrix { size: number; rows: boolean[][]; hole: number }
/** Undefined when there is too much text for a code. */
export function qrMatrix(text: string, logo = false): QrMatrix | undefined {
  // A logo hides a part of the code, which the highest level of error correction makes up for.
  for (const ecc of logo ? (['H'] as const) : (['M', 'L'] as const)) {
    try {
      const { size, data } = encode(text, { ecc, border: 0, boostEcc: !logo, minVersion: logo ? 3 : 1 });
      const hole = logo ? 2 * Math.floor((size * 0.24) / 2) + 1 : 0, from = (size - hole) / 2;
      return { size, hole, rows: data.map((r, y) => r.map((on, x) => on && !(x >= from && x < from + hole && y >= from && y < from + hole))) };
    } catch { /* Too long for this level. */ }
  }
  return undefined;
}
/** The dark modules as one outline, in modules from the top left of the quiet zone. */
export function qrPath({ rows }: QrMatrix): string {
  let d = '';
  for (const [y, row] of rows.entries()) for (let x = 0; x < row.length; x++) {
    if (!row[x]) continue;
    const from = x;
    while (row[x + 1]) x++;
    d += `M${from + QUIET} ${y + QUIET}h${x - from + 1}v1h-${x - from + 1}z`;
  }
  return d;
}
/** Where the logo goes: a square with a little air around it. */
export const logoBox = ({ size, hole }: QrMatrix) => ({ at: QUIET + (size - hole) / 2 + 0.6, width: hole - 1.2 });

const luminance = (hex: string) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)).reduce((n, v, i) => n + v * [0.2126, 0.7152, 0.0722][i], 0);
/** Why a scanner could have trouble with these colours, if it could. */
export function colorProblem(dark: string, light: string): string | undefined {
  const [d, l] = [luminance(dark), luminance(light)];
  if (d >= l) return 'The code must be darker than its background. Many phones cannot read it otherwise.';
  return (l + 0.05) / (d + 0.05) < 4 ? 'These colours are too similar. Some phones may not be able to read the code.' : undefined;
}
