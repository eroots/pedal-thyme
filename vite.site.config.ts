// The pedal library site: a catalogue and a read-only pedalboard (site/) built on the app's engine, for
// a web host. Unlike the app it is ordinary files (dist-site/), not one double-clickable file.
import { defineConfig, type Plugin } from 'vite';
import { library } from './site/library-plugin.mjs';

/** The page loads only its own files and connects nowhere. */
const CSP = [
  "default-src 'none'",
  "script-src 'self'",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data:",
  "font-src 'self' data:",
  "connect-src 'none'",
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
  // Relative, so the page works from any folder of a site.
  base: './',
  plugins: [library(), csp()],
  build: { outDir: '../dist-site', emptyOutDir: true },
  server: { port: 5174, strictPort: true, fs: { allow: ['..'] } },
});
