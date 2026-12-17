// Build side of the library site: reads the library folder (one folder per pedal: its details, its
// schematic, its pictures) and hands the page `virtual:pedals`, with the pictures resized.
//
// The folder is PEDAL_LIBRARY (set it in .env.local); without it the samples in site/sample-library
// are used. Plain JavaScript, so the build doesn't need Node's type definitions.
import { existsSync, mkdirSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { dirname, join, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';
import { loadEnv } from 'vite';
import { CARD, frameOf } from './photo-frame.mjs';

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
      cardWith: slugOf(text(info.card_with)), cardLead: info.card_lead === true,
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
      ...plain(card), status: RANK[best], builds: builds.length, aka: others.map(b => b.slug),
      photos: order.flatMap(b => b.photos.map(ph => ({ ...ph, status: b.status }))),
    };
  });
}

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
    load: id => (id === RESOLVED ? `export default ${JSON.stringify(site.show_prices ? pedals : pedals.map(p => ({ ...p, price: null, weekly: null })))};\nexport const site = ${JSON.stringify({ ...site, turnstile })};` : null),
    generateBundle() {
      if (!building) return;
      for (const p of pedals) for (const photo of p.photos) for (const { src } of [photo.thumb, photo.full]) {
        this.emitFile({ type: 'asset', fileName: src, source: readFileSync(join(CACHE, src.slice('photos/'.length))) });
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
