// Build side of the library site: reads the library folder (one folder per pedal: its details, its
// schematic, its pictures) and hands the page `virtual:pedals`, with the pictures resized.
//
// The folder is PEDAL_LIBRARY (set it in .env.local); without it the samples in site/sample-library
// are used. Plain JavaScript, so the build doesn't need Node's type definitions.
import { existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';
import { loadEnv } from 'vite';
import { CARD, frameOf } from './photo-frame.mjs';
import { shelfOrder } from './shelf.ts';

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(HERE, '..');
const CACHE = join(ROOT, 'node_modules', '.cache', 'pedal-site', 'photos');
const ID = 'virtual:pedals', RESOLVED = `\0${ID}`;
/** Picture widths (px): the catalogue card and the pedal's details. */
const SIZES = { thumb: 640, full: 1600 };
const slugOf = s => s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
const text = v => (typeof v === 'string' ? v.trim() : '');
/** One entry per line (or per list item); empty when there are none. */
const lines = v => (Array.isArray(v) ? v : String(v ?? '').split(/\r?\n/)).map(text).filter(Boolean);
/** A positive amount, or null. */
const money = v => (typeof v === 'number' && isFinite(v) && v > 0 ? v : null);
const statusOf = v => (/sold/i.test(text(v)) ? 'sold' : /loan|rent/i.test(text(v)) ? 'loan' : /board/i.test(text(v)) ? 'pedalboard' : 'available');
/** The site's own settings (site/site.json in the library folder), with their defaults. */
const TEST_SITE_KEY = '1x00000000000000000000AA';
const SITE = { title: 'Pedal Library', show_prices: true, weekly_percent: 5, cap_percent: 50, minimum_weeks: 1, email: '', instagram: '', facebook: '' };
function siteOf(library, warn) {
  const file = join(library, 'site', 'site.json');
  if (!existsSync(file)) return { ...SITE };
  try {
    const d = JSON.parse(readFileSync(file, 'utf8')), out = { ...SITE };
    for (const k of Object.keys(SITE)) if (typeof d[k] === typeof SITE[k]) out[k] = d[k];
    return out;
  } catch (err) { warn(`site.json couldn't be read (${err.message})`); return { ...SITE }; }
}

/**
 * One picture at the page's sizes, made once and kept in node_modules/.cache. The card's picture is
 * cropped around the pedal (photo-frame.mjs), so every card shows its pedal in the same place; the
 * details show the whole picture.
 */
async function resized(slug, file, name) {
  const stem = slugOf(name.replace(/\.[^.]+$/, '')), dir = join(CACHE, slug), out = {};
  mkdirSync(dir, { recursive: true });
  const changed = statSync(file).mtimeMs;
  for (const [key, width] of Object.entries(SIZES)) {
    const rel = `${slug}/${stem}-${key === 'thumb' ? 'card' : width}.webp`, to = join(CACHE, rel);
    if (!existsSync(to) || statSync(to).mtimeMs < changed) {
      // rotate() turns the picture the way the camera held it; the camera's own data (place, date) is dropped.
      const upright = await sharp(file).rotate().toBuffer(), frame = key === 'thumb' ? await frameOf(upright) : null;
      const sized = frame
        ? sharp(upright).extract(frame).resize({ width, height: Math.round(width / CARD.ratio), withoutEnlargement: true })
        : sharp(upright).resize({ width, withoutEnlargement: true });
      await sized.webp({ quality: 78 }).toFile(to);
    }
    const meta = await sharp(to).metadata();
    out[key] = { src: `photos/${rel}`, width: meta.width, height: meta.height };
  }
  return out;
}

async function scan(library, warn) {
  const root = join(library, 'pedals');
  if (!existsSync(root)) { warn(`no pedals folder in ${library}`); return []; }
  const pedals = [];
  for (const folder of readdirSync(root).sort()) {
    const dir = join(root, folder);
    if (/^[_.]/.test(folder) || !statSync(dir).isDirectory()) continue;
    const slug = slugOf(folder), files = readdirSync(dir);
    let info = {};
    try { info = JSON.parse(readFileSync(join(dir, 'pedal.json'), 'utf8')); } catch (err) { warn(`${folder}: pedal.json couldn't be read (${err.message})`); }
    // Taken off the site in the inventory app: its folder stays, the page leaves it out.
    if (info.published === false) continue;
    // schematic.pfl.json is the one the inventory app publishes: it wins over any put there by hand.
    const isApps = f => f.toLowerCase() === 'schematic.pfl.json';
    const schematics = files.filter(f => /\.pfl\.json$/i.test(f)).sort((a, b) => isApps(b) - isApps(a) || a.localeCompare(b));
    if (schematics.length > 1 && !isApps(schematics[0])) warn(`${folder}: more than one schematic; using ${schematics[0]}`);
    let project = null;
    if (schematics.length) {
      try {
        const d = JSON.parse(readFileSync(join(dir, schematics[0]), 'utf8'));
        // Only what the page needs: not the trace picture, veroboard layouts or view.
        project = d.kind ? { kind: d.kind, version: d.version, name: d.name, saved: d.saved, schematic: d.schematic } : d;
      } catch (err) { warn(`${folder}: ${schematics[0]} couldn't be read (${err.message})`); }
    }
    const photoDir = join(dir, 'photos'), photos = [];
    if (existsSync(photoDir)) {
      const isMain = f => /^main\./i.test(f);
      const names = readdirSync(photoDir).filter(f => /\.(jpe?g|png|webp)$/i.test(f)).sort((a, b) => isMain(b) - isMain(a) || a.localeCompare(b));
      for (const name of names) {
        try { photos.push(await resized(slug, join(photoDir, name), name)); } catch (err) { warn(`${folder}: ${name} couldn't be read (${err.message})`); }
      }
    }
    // `build` (the inventory's name for it) stays out of the page.
    pedals.push({
      slug, name: text(info.name) || text(project?.name) || folder, alias: text(info.alias), type: text(info.type),
      category: text(info.category), tags: lines(info.tags), summary: text(info.summary), description: text(info.description),
      substitutions: lines(info.substitutions), price: money(info.price), weekly: money(info.weekly_fee),
      status: statusOf(info.status), power: text(info.power), photos, project,
      featured: info.featured === true, cardWith: slugOf(text(info.card_with)), cardLead: info.card_lead === true,
    });
  }
  return shareCards(pedals, warn);
}

/** Best first: what a card says when its builds differ. */
const RANK = ['available', 'loan', 'pedalboard', 'sold'];
const rank = p => RANK.indexOf(p.status);
/**
 * Builds of one pedal on one card (the inventory app's "Same card as": `card_with` names the card's
 * folder). The card keeps its own pedal's text, price and curve; it says the best status among its
 * builds, and leads with the photo of a build that has it (when several do: the one marked
 * `card_lead`, else the card's own). Each photo carries its build's status, and the other builds'
 * folder names still find the card in links.
 */
function shareCards(pedals, warn) {
  const bySlug = new Map(pedals.map(p => [p.slug, p])), extras = new Map();
  for (const p of pedals) {
    if (!p.cardWith) continue;
    const card = bySlug.get(p.cardWith);
    if (!card || card === p || card.cardWith) { warn(`${p.slug}: no card "${p.cardWith}" to join; it has its own`); p.cardWith = ''; continue; }
    extras.set(card.slug, [...(extras.get(card.slug) ?? []), p]);
  }
  const plain = ({ cardWith, cardLead, ...p }) => ({ ...p, builds: 1, aka: [] });
  return pedals.filter(p => !p.cardWith).map(card => {
    const others = extras.get(card.slug);
    if (!others) return plain(card);
    const builds = [card, ...others], best = Math.min(...builds.map(rank));
    const tied = builds.filter(b => rank(b) === best), lead = tied.find(b => b.cardLead) ?? tied[0];
    const order = [lead, ...builds.filter(b => b !== lead).sort((a, b) => rank(a) - rank(b))];
    return {
      ...plain(card), status: RANK[best], builds: builds.length, aka: others.map(b => b.slug), featured: builds.some(b => b.featured),
      photos: order.flatMap(b => b.photos.map(ph => ({ ...ph, status: b.status }))),
    };
  });
}

/**
 * The picture a shared link shows (share.jpg, 1200 x 630): the first three pedals on the shelf that have
 * photos (site/shelf.ts: the Featured ones first), as long as they are Featured or available.
 */
const SHARE = { width: 1200, height: 630, count: 3 };
const SHARE_BACKGROUND = '#1f2d28';
async function shareImage(pedals, warn) {
  const picks = shelfOrder(pedals, p => p).filter(p => p.photos.length && (p.featured || p.status === 'available')).slice(0, SHARE.count);
  if (!picks.length) { warn('no pedal photos for share.jpg'); return null; }
  const w = Math.floor(SHARE.width / picks.length);
  const tiles = await Promise.all(picks.map(p => sharp(join(CACHE, p.photos[0].thumb.src.slice('photos/'.length)))
    .resize({ width: w, height: SHARE.height, fit: 'cover' }).toBuffer()));
  return sharp({ create: { width: SHARE.width, height: SHARE.height, channels: 3, background: SHARE_BACKGROUND } })
    .composite(tiles.map((input, i) => ({ input, left: i * w, top: 0 })))
    .jpeg({ quality: 82 }).toBuffer();
}
/** One pedal's link picture: its card photo, whole, in the middle of the 1200 x 630 frame. */
async function pedalShareImage(p) {
  const photo = await sharp(join(CACHE, p.photos[0].thumb.src.slice('photos/'.length))).resize({ height: SHARE.height }).toBuffer();
  return sharp({ create: { width: SHARE.width, height: SHARE.height, channels: 3, background: SHARE_BACKGROUND } })
    .composite([{ input: photo, gravity: 'centre' }]).jpeg({ quality: 82 }).toBuffer();
}

/* ---------- A page per pedal, and what search engines read ---------- */
export const SITE_URL = 'https://rootedaudioeffects.com';
export const pedalPath = slug => `/pedals/${slug}/`;
const escAttr = s => String(s).replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const ABOUT = {
  available: 'Available to borrow in Ottawa.',
  loan: 'Out on loan right now: ask about it for when it is back.',
  pedalboard: 'On my own pedalboard: ask to try it, or to have one built.',
  sold: 'Out of stock: get in touch and I can build another.',
};
const sentenceCut = (s, max) => (s.length <= max ? s : `${s.slice(0, max).replace(/\s+\S*$/, '')}…`);
/** The search-result and link-preview text of one pedal's page. */
export function pedalMeta(p) {
  const title = p.alias || p.name, based = p.alias && p.name ? ` (based on the ${p.name})` : '';
  const lead = p.summary || sentenceCut(p.description, 150) || [p.type, based.trim()].filter(Boolean).join(' ');
  return {
    title: `${title}${based} - Rooted Audio Pedal Library, Ottawa`,
    description: sentenceCut(`${lead.replace(/\s+/g, ' ').trim()}${/[.!?…]$/.test(lead.trim()) ? '' : '.'} ${ABOUT[p.status]}`, 240),
    alt: `The ${title} pedal`,
  };
}
/** The main page's HTML with one pedal's title, description, preview picture and address. */
export function pedalPage(html, p) {
  const m = pedalMeta(p), url = `${SITE_URL}${pedalPath(p.slug)}`;
  const image = p.photos.length ? `${SITE_URL}/photos/${p.slug}/share.jpg` : null;
  const set = (re, value) => { html = html.replace(re, (_, a, b) => `${a}${escAttr(value)}${b}`); };
  set(/(<title>)[^<]*(<\/title>)/, m.title);
  set(/(<meta name="description" content=")[^"]*(")/, m.description);
  set(/(<meta property="og:title" content=")[^"]*(")/, m.title);
  set(/(<meta property="og:description" content=")[^"]*(")/, m.description);
  set(/(<meta property="og:url" content=")[^"]*(")/, url);
  set(/(<link rel="canonical" href=")[^"]*(")/, url);
  if (image) {
    set(/(<meta property="og:image" content=")[^"]*(")/, image);
    set(/(<meta property="og:image:alt" content=")[^"]*(")/, m.alt);
  }
  return html;
}
/** sitemap.xml: the main page and every pedal's. */
export const sitemap = pedals => `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${[`${SITE_URL}/`, ...pedals.map(p => `${SITE_URL}${pedalPath(p.slug)}`)].map(u => `  <url><loc>${escAttr(u)}</loc></url>`).join('\n')}
</urlset>
`;
export const robots = () => `User-agent: *\nAllow: /\n\nSitemap: ${SITE_URL}/sitemap.xml\n`;
/** The page's own data: pictures by their address from the site's root, so they load on a pedal's page too. */
const rooted = p => ({ ...p, photos: p.photos.map(ph => ({ ...ph, thumb: { ...ph.thumb, src: `/${ph.thumb.src}` }, full: { ...ph.full, src: `/${ph.full.src}` } })) });

export function library() {
  let dir = '', pedals = [], site = { ...SITE }, building = false, turnstile = '';
  const warn = m => console.warn(`[library] ${m}`);
  return {
    name: 'site-library',
    configResolved(config) {
      building = config.command === 'build';
      const env = loadEnv(config.mode, ROOT, 'PEDAL_'), set = env.PEDAL_LIBRARY;
      // The contact form's spam check (Cloudflare Turnstile): its site key, which is public. Without
      // one, Cloudflare's test key, which passes everyone and works only with its test secret.
      turnstile = env.PEDAL_TURNSTILE_SITE_KEY || TEST_SITE_KEY;
      if (building && turnstile === TEST_SITE_KEY) warn('no PEDAL_TURNSTILE_SITE_KEY in .env.local: the contact form uses the Turnstile test key');
      dir = set ? resolve(ROOT, set) : join(HERE, 'sample-library');
      if (set && !existsSync(dir)) throw new Error(`PEDAL_LIBRARY (${dir}) doesn't exist`);
      console.log(`[library] ${dir}`);
    },
    async buildStart() { pedals = await scan(dir, warn); site = siteOf(dir, warn); },
    resolveId: id => (id === ID ? RESOLVED : null),
    // Without prices on the site, they aren't in its files either.
    load: id => (id === RESOLVED ? `export default ${JSON.stringify((site.show_prices ? pedals : pedals.map(p => ({ ...p, price: null, weekly: null }))).map(rooted))};\nexport const site = ${JSON.stringify({ ...site, turnstile })};` : null),
    async generateBundle() {
      if (!building) return;
      const share = await shareImage(pedals, warn);
      if (share) this.emitFile({ type: 'asset', fileName: 'share.jpg', source: share });
      for (const p of pedals) {
        if (p.photos.length) this.emitFile({ type: 'asset', fileName: `photos/${p.slug}/share.jpg`, source: await pedalShareImage(p) });
      }
      this.emitFile({ type: 'asset', fileName: 'sitemap.xml', source: sitemap(pedals) });
      this.emitFile({ type: 'asset', fileName: 'robots.txt', source: robots() });
      for (const p of pedals) for (const photo of p.photos) for (const { src } of [photo.thumb, photo.full]) {
        this.emitFile({ type: 'asset', fileName: src, source: readFileSync(join(CACHE, src.slice('photos/'.length))) });
      }
    },
    // After the main page is written: a copy of it per pedal, with that pedal's title, text and picture.
    writeBundle(options) {
      if (!building) return;
      const out = options.dir, html = readFileSync(join(out, 'index.html'), 'utf8');
      for (const p of pedals) {
        const dir = join(out, 'pedals', p.slug);
        mkdirSync(dir, { recursive: true });
        writeFileSync(join(dir, 'index.html'), pedalPage(html, p));
      }
    },
    configureServer(server) {
      // The resized pictures, straight from the cache.
      server.middlewares.use('/photos', (req, res, next) => {
        const file = resolve(CACHE, `.${decodeURIComponent((req.url ?? '').split('?')[0])}`);
        if (!file.startsWith(CACHE + sep) || !existsSync(file)) { next(); return; }
        res.setHeader('Content-Type', 'image/webp');
        res.end(readFileSync(file));
      });
      // The library changed: read it again and reload the page.
      const root = resolve(dir);
      server.watcher.add([join(root, 'pedals'), join(root, 'site')]);
      let timer;
      const changed = path => {
        if (!resolve(path).startsWith(root)) return;
        clearTimeout(timer);
        timer = setTimeout(async () => {
          pedals = await scan(dir, warn);
          site = siteOf(dir, warn);
          const mod = server.moduleGraph.getModuleById(RESOLVED);
          if (mod) server.moduleGraph.invalidateModule(mod);
          server.ws.send({ type: 'full-reload' });
        }, 300);
      };
      server.watcher.on('add', changed).on('unlink', changed).on('change', changed);
    },
  };
}
