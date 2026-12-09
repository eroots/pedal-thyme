import { describe, expect, it } from 'vitest';
import { isEmail, message, parse } from '../worker/mail';

const ok = { name: 'Sam', email: 'sam@example.com', want: 'try', note: 'The fuzz, please.', token: 't' };
/** The body of a message, decoded. */
const bodyOf = (raw: string) => {
  const b64 = raw.split('\r\n\r\n')[1].replace(/\s/g, '');
  return new TextDecoder().decode(Uint8Array.from(atob(b64), c => c.charCodeAt(0)));
};

describe('the contact form request', () => {
  it('takes a complete form', () => {
    expect(parse(ok)).toMatchObject({ name: 'Sam', email: 'sam@example.com', want: 'try', trap: '' });
  });
  it('says what is missing', () => {
    expect(parse({ ...ok, name: ' ' })).toEqual({ error: 'Add your name.' });
    expect(parse({ ...ok, email: 'sam' })).toEqual({ error: 'Add an e-mail address I can reply to.' });
    expect(parse({ ...ok, note: '' })).toEqual({ error: 'Add your message.' });
    expect(parse(null)).toHaveProperty('error');
  });
  it('turns away addresses that could add a header', () => {
    expect(isEmail('a@b.co')).toBe(true);
    expect(isEmail('a@b.co\r\nBcc: x@y.z')).toBe(false);
    expect(isEmail('a b@c.d')).toBe(false);
    expect(isEmail('<a@b.c>')).toBe(false);
  });
  it('an unknown topic is "anything else"', () => {
    expect(parse({ ...ok, want: 'nope' })).toMatchObject({ want: 'other' });
  });
});

describe('the e-mail', () => {
  it('comes from the site, answers to the visitor', () => {
    const r = parse(ok);
    if ('error' in r) throw new Error(r.error);
    const { raw, subject } = message(r, 'library@example.org', 'me@example.net', new Date(0), 'id1');
    expect(subject).toBe('Pedal library: try a pedal (Sam)');
    expect(raw).toContain('From: Pedal library <library@example.org>\r\n');
    expect(raw).toContain('To: <me@example.net>\r\n');
    expect(raw).toContain('Reply-To: "Sam" <sam@example.com>\r\n');
    expect(raw).toContain('Message-ID: <id1@example.org>\r\n');
    expect(bodyOf(raw)).toContain('The fuzz, please.');
  });
  it('keeps a name on its one header line, and encodes what isn’t ASCII', () => {
    const r = parse({ ...ok, name: 'Zoë "x" \n Bcc: y@z.w' });
    if ('error' in r) throw new Error(r.error);
    const { raw } = message(r, 'library@example.org', 'me@example.net');
    const headers = raw.split('\r\n\r\n')[0].split('\r\n');
    expect(headers.some(h => h.startsWith('Bcc'))).toBe(false);
    expect(headers.find(h => h.startsWith('Reply-To:'))).toMatch(/^Reply-To: =\?UTF-8\?B\?[A-Za-z0-9+/=]+\?= <sam@example.com>$/);
    expect(headers.find(h => h.startsWith('Subject:'))).toMatch(/^Subject: =\?UTF-8\?B\?/);
    expect(bodyOf(raw)).toContain('Name: Zoë');
  });
});
