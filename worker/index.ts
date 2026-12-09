// The library site's Worker. Cloudflare serves the built files (dist-site/) by itself; this runs only
// for /api/ (wrangler.jsonc, run_worker_first): the contact form posts to /api/request and the
// request is e-mailed to the library through Cloudflare Email Routing.
//
// Secrets (wrangler secret put …; for `wrangler dev`, in .dev.vars):
//   CONTACT_TO        where requests go: an address verified in Email Routing
//   TURNSTILE_SECRET  the Turnstile widget's secret key, for the spam check
// CONTACT_FROM (wrangler.jsonc) is the sender: an address on the site's own domain.
import { EmailMessage } from 'cloudflare:email';
import { message, parse } from './mail';

interface Env {
  ASSETS: { fetch(req: Request): Promise<Response> };
  MAILER: { send(m: EmailMessage): Promise<void> };
  CONTACT_FROM: string;
  CONTACT_TO: string;
  TURNSTILE_SECRET: string;
}

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', 'cache-control': 'no-store' } });

/** Cloudflare's answer on the page's Turnstile token: a person, or not. */
async function human(token: string, secret: string, ip: string | null): Promise<boolean> {
  if (!token) return false;
  const form = new FormData();
  form.append('secret', secret);
  form.append('response', token);
  if (ip) form.append('remoteip', ip);
  const res = await fetch('https://challenges.cloudflare.com/turnstile/v0/siteverify', { method: 'POST', body: form });
  const out = await res.json() as { success?: boolean };
  return out.success === true;
}

async function request(req: Request, env: Env): Promise<Response> {
  if (req.method !== 'POST') return json({ error: 'Not here.' }, 405);
  // Only from the site's own page.
  const origin = req.headers.get('origin');
  if (origin && origin !== new URL(req.url).origin) return json({ error: 'Not from this site.' }, 403);
  if (Number(req.headers.get('content-length') ?? 0) > 20_000) return json({ error: 'Your message is too long.' }, 413);
  if (!env.CONTACT_TO || !env.CONTACT_FROM || !env.TURNSTILE_SECRET) return json({ error: 'The form isn’t set up yet.' }, 503);

  let data: unknown;
  try { data = await req.json(); } catch { return json({ error: 'Something went wrong with the form.' }, 400); }
  const r = parse(data);
  if ('error' in r) return json(r, 400);
  // The hidden field only a bot fills in: tell it all went well, send nothing.
  if (r.trap) return json({ ok: true });
  if (!await human(r.token, env.TURNSTILE_SECRET, req.headers.get('cf-connecting-ip'))) {
    return json({ error: 'The spam check didn’t go through. Please try again.', retry: true }, 403);
  }

  const { raw } = message(r, env.CONTACT_FROM, env.CONTACT_TO);
  try {
    await env.MAILER.send(new EmailMessage(env.CONTACT_FROM, env.CONTACT_TO, raw));
  } catch (err) {
    console.error('send failed', err);
    return json({ error: 'Your message couldn’t be sent just now.' }, 502);
  }
  return json({ ok: true });
}

export default {
  async fetch(req: Request, env: Env): Promise<Response> {
    const { pathname } = new URL(req.url);
    if (pathname === '/api/request') return request(req, env);
    if (pathname.startsWith('/api/')) return json({ error: 'Not here.' }, 404);
    return env.ASSETS.fetch(req);
  },
};
