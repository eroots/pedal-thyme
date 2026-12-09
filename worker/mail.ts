// The contact form's request, checked and turned into an e-mail. Plain functions, no Cloudflare
// imports, so the tests can run them; worker/index.ts sends what these make.

export type Want = 'try' | 'mod' | 'other';
export const WANT: Record<Want, string> = { try: 'Try a pedal', mod: 'Mods or repairs', other: 'Anything else' };

/** What the page sends: the visitor's form, the spam check's token, and the field only bots fill in. */
export interface Request { name: string; email: string; want: Want; note: string; token: string; trap: string }
export const LIMITS = { name: 100, email: 200, note: 5000 };

/** A plain address: one @, a dot in the domain, no spaces or line breaks (so nothing can be slipped into a header). */
export const isEmail = (s: string) => s.length <= LIMITS.email && /^[^\s@<>()",;:\\]+@[^\s@<>()",;:\\]+\.[^\s@<>()",;:\\]+$/.test(s);

/** The request from the page's JSON, or what is wrong with it (shown to the visitor). */
export function parse(data: unknown): Request | { error: string } {
  if (!data || typeof data !== 'object') return { error: 'Something went wrong with the form.' };
  const d = data as Record<string, unknown>, get = (k: string) => (typeof d[k] === 'string' ? (d[k] as string).trim() : '');
  const r: Request = { name: get('name'), email: get('email'), want: get('want') as Want, note: get('note'), token: get('token'), trap: get('website') };
  if (!(r.want in WANT)) r.want = 'other';
  if (!r.name) return { error: 'Add your name.' };
  if (r.name.length > LIMITS.name) return { error: 'That name is too long.' };
  if (!isEmail(r.email)) return { error: 'Add an e-mail address I can reply to.' };
  if (!r.note) return { error: 'Add your message.' };
  if (r.note.length > LIMITS.note) return { error: `Your message is too long (${LIMITS.note} characters at most).` };
  return r;
}

/** One header's text in RFC 2047 form when it isn't plain ASCII. */
const encoded = (s: string) => (/^[\x20-\x7e]*$/.test(s) ? s : `=?UTF-8?B?${base64(s)}?=`);
function base64(s: string): string {
  let bin = '';
  for (const b of new TextEncoder().encode(s)) bin += String.fromCharCode(b);
  return btoa(bin);
}
/** Line breaks and control characters out: header text stays on its one line. */
const oneLine = (s: string) => s.replace(/[\x00-\x1f\x7f]+/g, ' ');
/** A person's name before their address: quoted when plain ASCII (so a comma or < in it is only text), else encoded. */
const displayName = (s: string) => { const t = oneLine(s).replace(/["\\]/g, ''); return /^[\x20-\x7e]*$/.test(t) ? `"${t}"` : encoded(t); };

/** The e-mail to the library, from its own address, with Reply-To set to the visitor's: pressing Reply answers them. */
export function message(r: Request, from: string, to: string, now = new Date(), id: string = crypto.randomUUID()): { subject: string; raw: string } {
  const subject = `Pedal library: ${WANT[r.want].toLowerCase()} (${oneLine(r.name)})`;
  const body = [`Name: ${r.name}`, `E-mail: ${r.email}`, `About: ${WANT[r.want]}`, '', r.note, '', '--', 'Sent from the form on rootedaudioeffects.com. Reply to answer them.'].join('\r\n');
  const domain = from.split('@')[1];
  const raw = [
    `From: ${encoded('Pedal library')} <${from}>`,
    `To: <${to}>`,
    `Reply-To: ${displayName(r.name)} <${r.email}>`,
    `Subject: ${encoded(subject)}`,
    `Date: ${now.toUTCString().replace('GMT', '+0000')}`,
    `Message-ID: <${id}@${domain}>`,
    'MIME-Version: 1.0',
    'Content-Type: text/plain; charset=UTF-8',
    'Content-Transfer-Encoding: base64',
    '',
    (base64(body).match(/.{1,76}/g) ?? []).join('\r\n'),
    '',
  ].join('\r\n');
  return { subject, raw };
}
