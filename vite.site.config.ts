// The pedal library site: a catalogue and a read-only pedalboard (site/) built on the app's engine, for
// a web host. Unlike the app it is ordinary files (dist-site/), not one double-clickable file.
import { defineConfig, type Plugin } from 'vite';
import { library } from './site/library-plugin.mjs';

/** The page loads only its own files, with two exceptions, both Cloudflare's: Web Analytics, which the
 *  host adds to the page to count visits (its script, and where it sends the counts; cookie-free), and
 *  Turnstile, the contact form's spam check (its script and the frame it runs in). */
const CSP = [
  "default-src 'none'",
  "script-src 'self' https://static.cloudflareinsights.com https://challenges.cloudflare.com",
  "frame-src https://challenges.cloudflare.com",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data:",
  "font-src 'self' data:",
  "connect-src 'self' https://cloudflareinsights.com",
  "object-src 'none'",
  "base-uri 'none'",
  "form-action 'none'",
].join('; ');
const csp = (): Plugin => ({
  name: 'csp',
  apply: 'build',
  transformIndexHtml: html => html.replace('<meta charset="utf-8">', `<meta charset="utf-8">\n<meta http-equiv="Content-Security-Policy" content="${CSP}">`),
});

export default defineConfig({
  root: 'site',
  // From the site's root: each pedal has a copy of the page at /pedals/<name>/, and it loads the same files.
  base: '/',
  plugins: [library(), csp()],
  build: { outDir: '../dist-site', emptyOutDir: true },
  server: { port: 5174, strictPort: true, fs: { allow: ['..'] } },
});
