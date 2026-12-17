// The pedal library site: what the library is, the catalogue of pedals, a board to compare or stack them
// (a panel at the bottom that stays on screen and can be hidden; on a phone it shows one pedal's controls
// at a time),
// and a request form. Read-only: knobs and switches change a pedal for this visit only, and the schematics
// themselves are never shown. Nothing a visitor types leaves the page except through their own e-mail app.
// The curves are the pedals alone: an ideal source and no load, so no guitar or amp colours them.
// Every pedal starts with its knobs at noon, however its schematic was saved.
// The address keeps the board (?pedals=a,b&off=b&mode=stack) and can open a pedal (?show=a).
import '@fontsource/barlow/600.css';
import '@fontsource/barlow/700.css';
import '@fontsource/barlow/700-italic.css';
import '@fontsource-variable/literata';
import '@fontsource-variable/literata/wght-italic.css';
import '../src/styles.css';
import './viewer.css';
import libraryPedals, { site, type LibraryPedal } from 'virtual:pedals';
import { parse, type Want } from '../worker/mail';
import logo from '../src/ui/logo/logo.svg?raw';
import { BYPASS, isSilent, pedalIssues, type BoardMode } from '../src/builder/board';
import { parseProject } from '../src/builder/files';
import { initFrontPanel, type FrontPanel } from '../src/builder/frontpanel';
import { simulate } from '../src/builder/sim';
import { joinStages } from '../src/engine/chain';
import type { Netlist } from '../src/engine/netlist';
import { freqGrid } from '../src/playground/analysis';
import { extract, type Extraction } from '../src/schematic/extract';
import type { Schematic } from '../src/schematic/types';
import { KIND, hasCurve, shape, spark } from './kinds';
import { shelfOrder } from './shelf';
import { PLOT_MARGIN, cssVar, drawPlot, magRange, type PlotSeries } from '../src/ui/plot';

const $ = <T extends HTMLElement = HTMLInputElement>(sel: string): T => document.querySelector(sel) as T;
const esc = (s: unknown): string =>
  String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]!));
const listNames = (ns: string[]) => (ns.length > 1 ? `${ns.slice(0, -1).join(', ')} and ${ns[ns.length - 1]}` : ns[0] ?? '');
const plural = (n: number, one: string) => `${n} ${one}${n === 1 ? '' : 's'}`;
const RANGE: [number, number] = [20, 20000];
const FREQS = freqGrid(...RANGE, 300);

/* ---------- The library ---------- */
/** A pedal that has a schematic, so it can go on the board. */
interface Pedal {
  slug: string; name: string;
  /** With its knobs at noon, and as the visitor has set them. */
  initial: Schematic; doc: Schematic;
  /** The circuit as the visitor has set it, and at noon. */
  ex: Extraction; noon: Extraction;
  /** It can't be shown: its schematic has errors, or nothing gets from its input to its output. */
  broken: boolean;
}
/** A catalogue entry: every pedal has one, with or without a schematic. `curve`: its shape at noon, for its card. */
interface Entry { info: LibraryPedal; pedal: Pedal | null; curve: number[] | null }
/** A pedal's own name if it has one (then what it is based on is said beside it), else what it is. */
const titleOf = (info: LibraryPedal) => info.alias || info.name;
const basedOn = (info: LibraryPedal) => (info.alias && info.name !== info.alias ? info.name : '');
const fake = (netlist: Netlist): Extraction => ({ netlist, pinNet: new Map(), nets: new Map(), issues: [] });
const isBroken = (ex: Extraction): boolean => pedalIssues(ex).errors.length > 0 || isSilent(simulate(ex, [], freqGrid(...RANGE, 40), null).out.mag);
/**
 * The pedal with every knob at noon: where a schematic's knobs were left when it was saved says nothing
 * about the pedal. Trimpots are set once inside the box, and switches have no middle, so both stay.
 */
const atNoon = (doc: Schematic): Schematic => ({
  ...doc,
  parts: doc.parts.map(p => ((p.kind === 'POT' || p.kind === 'RHEO') && !p.props?.trim ? { ...p, props: { ...p.props, turn: 0.5 } } : p)),
});
function pedalOf(info: LibraryPedal): Pedal | null {
  // Only the kinds that shape tone get curves (kinds.ts), whatever files a pedal has.
  if (!info.project || !hasCurve(info.type)) return null;
  try {
    const doc = atNoon(parseProject(JSON.stringify(info.project)).schematic), ex = extract(doc);
    return { slug: info.slug, name: titleOf(info), initial: doc, doc, ex, noon: ex, broken: isBroken(ex) };
  } catch (err) {
    console.warn(`${info.slug}: its schematic couldn't be read: ${(err as Error).message}`);
    return null;
  }
}
const STATUS = { available: 'Available', loan: 'Out on loan', pedalboard: 'On my pedalboard', sold: 'Out of stock' } as const;
/** It can be borrowed or bought as it is (now, or once it's back). */
const forLoan = (info: LibraryPedal) => info.status === 'available' || info.status === 'loan';
/**
 * With prices, the page explains borrowing by the week and shows each pedal's price and fee. Without
 * (site.json's show_prices, or ?prices=off to see how it looks), it says what each status means instead.
 */
const priced = site.show_prices && new URLSearchParams(location.search).get('prices') !== 'off';
for (const el of document.querySelectorAll<HTMLElement>(`[data-prices="${priced ? 'off' : 'on'}"]`)) el.remove();
const CARD_FREQS = freqGrid(...RANGE, 120);
const unsorted: Entry[] = libraryPedals.map(info => {
  const pedal = pedalOf(info);
  return {
    info: priced ? info : { ...info, price: null, weekly: null }, pedal,
    curve: pedal && !pedal.broken ? shape(simulate(pedal.noon, [], CARD_FREQS, null).out.mag) : null,
  };
});
/** One shelf: the Featured pedals first, then a kind at a time; within each, what can be had now comes first. */
const entries = shelfOrder(unsorted, e => e.info);
// A card's other builds' folder names find it too (old links to them).
const entryOf = new Map(entries.flatMap(e => [e.info.slug, ...e.info.aka].map(slug => [slug, e] as const)));
const bySlug = new Map(entries.flatMap(e => (e.pedal ? [[e.info.slug, e.pedal] as const] : [])));

/* ---------- Prices and fees ---------- */
const money = (x: number) => `$${Number.isInteger(x) ? x : x.toFixed(2)}`;
/** A week's fee at this price: a share of it, to the dollar. */
const feeAt = (price: number) => Math.max(1, Math.round(price * site.weekly_percent / 100));
const weeklyOf = (info: LibraryPedal): number | null => (info.price === null ? null : info.weekly ?? feeAt(info.price));
/** The week in which the fees reach the cap, and the pedal is the borrower's. */
const capWeeks = (price: number, weekly: number) => Math.ceil(price * site.cap_percent / 100 / weekly);

/* ---------- The page's fixed parts ---------- */
// The tab's title is the page's own (index.html): what search engines and shared links show too.
$<HTMLElement>('#sLogo').innerHTML = logo;
const fill: Record<string, string> = {
  weekly: `${site.weekly_percent}%`,
  example: `${money(feeAt(100))} a week on a $100 pedal`,
  minimum: plural(site.minimum_weeks, 'week'),
  capWeeks: plural(capWeeks(100, feeAt(100)), 'week'),
};
for (const el of document.querySelectorAll<HTMLElement>('[data-fill]')) el.textContent = fill[el.dataset.fill!] ?? '';
const instagram = site.instagram && (/^https?:/.test(site.instagram) ? site.instagram : `https://instagram.com/${site.instagram.replace(/^@/, '')}`);
const links = [
  site.email && `<a href="mailto:${esc(site.email)}">${esc(site.email)}</a>`,
  instagram && `<a href="${esc(instagram)}" rel="noopener">Instagram</a>`,
  /^https?:/.test(site.facebook) && `<a href="${esc(site.facebook)}" rel="noopener">Facebook Marketplace</a>`,
].filter(Boolean).join(' · ');
$<HTMLElement>('#sLinks').innerHTML = links;

/* ---------- Light or dark ---------- */
type Theme = 'light' | 'dark';
const systemDark = matchMedia('(prefers-color-scheme: dark)');
const themeBtn = $<HTMLButtonElement>('#sTheme');
/** The visitor's choice if they have made one (kept on their device), else their device's setting. */
function chosenTheme(): Theme | null {
  try { const t = localStorage.getItem('theme'); return t === 'light' || t === 'dark' ? t : null; } catch { return null; }
}
const isDark = () => document.documentElement.dataset.theme === 'dark';
function setTheme(theme: Theme): void {
  document.documentElement.dataset.theme = theme;
  const other = theme === 'dark' ? 'light' : 'dark';
  themeBtn.textContent = theme === 'dark' ? '☀' : '☾';
  themeBtn.title = `Switch to ${other} colours`;
  themeBtn.setAttribute('aria-label', themeBtn.title);
}
setTheme(chosenTheme() ?? (systemDark.matches ? 'dark' : 'light'));

/* ---------- The board, kept in the address ---------- */
interface Slot { pedal: Pedal; on: boolean }
const board: { slots: Slot[]; mode: BoardMode } = { slots: [], mode: 'compare' };
function readUrl(): void {
  const q = new URLSearchParams(location.search), off = new Set((q.get('off') ?? '').split(','));
  const seen = new Set<string>();
  board.slots = (q.get('pedals') ?? '').split(',').flatMap(s => {
    const pedal = bySlug.get(s);
    if (!pedal || seen.has(s)) return [];
    seen.add(s);
    return [{ pedal, on: !off.has(s) }];
  });
  if (q.get('mode') === 'stack') board.mode = 'stack';
}
function writeUrl(): void {
  const q = new URLSearchParams();
  if (board.slots.length) q.set('pedals', board.slots.map(s => s.pedal.slug).join(','));
  const off = board.slots.filter(s => !s.on).map(s => s.pedal.slug);
  if (off.length) q.set('off', off.join(','));
  if (board.mode === 'stack') q.set('mode', 'stack');
  if (!priced && site.show_prices) q.set('prices', 'off');
  const text = q.toString().replace(/%2C/g, ',');
  try { history.replaceState(null, '', (text ? `?${text}` : location.pathname) + location.hash); } catch { /* e.g. opened as a file */ }
}
/** Pedals that are on and can be simulated. */
const live = () => board.slots.filter(s => s.on && !s.pedal.broken);

/* ---------- The catalogue ---------- */
const libEl = $<HTMLElement>('#vLibrary');
const onBoard = (p: Pedal | null) => !!p && board.slots.some(s => s.pedal === p);
const compareButton = (e: Entry) => (e.pedal
  ? `<button data-toggle aria-pressed="${onBoard(e.pedal)}" title="${onBoard(e.pedal) ? 'Take it out of the comparison' : 'Add its curve to the comparison'}">${onBoard(e.pedal) ? '✓ Comparing' : 'Compare'}</button>`
  : '');
const tags = (info: LibraryPedal) => (info.category ? `<span class="v-tag made">${esc(info.category)}</span>` : '') + (info.type ? `<span class="v-tag">${esc(info.type)}</span>` : '') +
  // A tag that only repeats the maker or the effect type says nothing new.
  info.tags.filter(t => ![info.category, info.type].some(x => x.toLowerCase() === t.toLowerCase())).map(t => `<span class="v-tag word">${esc(t)}</span>`).join('');
const statusBadge = (info: LibraryPedal) => `<span class="v-status ${info.status}">${STATUS[info.status]}</span>`;
/** On a card's photo: a banner across it for a pedal that's out of stock, else its status in the corner. */
const photoBadge = (info: LibraryPedal) => (info.status === 'sold' ? `<span class="v-banner">${STATUS.sold}</span>` : statusBadge(info));
function priceLine(info: LibraryPedal): string {
  const weekly = weeklyOf(info);
  if (info.price === null || weekly === null) return '';
  const rest = forLoan(info) ? `or ${money(weekly)} a week to borrow` : info.status === 'pedalboard' ? 'to have one built' : '';
  return `<p class="v-price"><b>${money(info.price)}</b>${rest ? ` <span>${rest}</span>` : ''}</p>`;
}
const words = (info: LibraryPedal) => info.tags.filter(t => ![info.category, info.type].some(x => x.toLowerCase() === t.toLowerCase()));
/**
 * The band under a card's photo: the pedal's EQ curve, or for a kind that a curve says nothing about, what
 * that kind does. Every card has one, so they line up along a row.
 */
function band(e: Entry): string {
  if (e.curve) return `<div class="v-eq">${spark(e.curve)}</div>`;
  return `<div class="v-eq"><p class="v-says">${esc(hasCurve(e.info.type) ? 'Curve to come' : KIND[e.info.type] ?? '')}</p></div>`;
}
// One sentence per line, so a line never breaks mid-way into the second sentence.
$<HTMLElement>('#sCount').innerHTML = entries.length
  ? '<span class="s-line">The EQs below show how a pedal shapes your tone with the knobs at noon.</span> <span class="s-line">Hit ‘Compare’ to see the full range of tones.</span>'
  : 'No pedals yet.';
function renderLibrary(): void {
  libEl.innerHTML = entries.map(e => {
    const { info } = e, pic = info.photos[0]?.thumb, from = basedOn(info), ws = words(info);
    return `<article class="v-card ${info.status}" data-slug="${esc(info.slug)}">
      <button class="v-photo" data-show aria-label="${esc(titleOf(info))}: details">${pic ? `<img src="${esc(pic.src)}" width="${pic.width}" height="${pic.height}" alt="" loading="lazy">` : '<span>No picture yet</span>'}${photoBadge(info)}</button>
      ${band(e)}
      <div class="v-card-body">
        ${info.type ? `<span class="v-kind">${esc(info.type)}</span>` : ''}
        <h3>${esc(titleOf(info))}</h3>
        ${from ? `<p class="v-based">Based on the ${esc(from)}</p>` : ''}
        ${ws.length ? `<p class="v-words">${ws.map(esc).join(' · ')}</p>` : ''}
        ${priceLine(info)}
        <div class="v-card-actions"><button class="primary" data-show>Details</button>${compareButton(e)}</div>
      </div>
    </article>`;
  }).join('');
}
function toggle(pedal: Pedal): void {
  const i = board.slots.findIndex(s => s.pedal === pedal);
  if (i >= 0) board.slots.splice(i, 1); else { board.slots.push({ pedal, on: true }); current = pedal; }
  // The first pedal brings the panel up where there is room for it; on a phone it would cover the cards.
  if (i < 0 && board.slots.length === 1 && roomy.matches) setDock(true);
  changed();
}
libEl.addEventListener('click', e => {
  const el = e.target as HTMLElement, entry = entryOf.get(el.closest<HTMLElement>('[data-slug]')?.dataset.slug ?? '');
  if (!entry) return;
  if (el.closest('[data-toggle]') && entry.pedal) toggle(entry.pedal);
  else if (el.closest('[data-show]')) showDetails(entry);
});
/* ---------- A pedal's details ---------- */
const dlg = $<HTMLDialogElement>('#vDetail');
let shown: Entry | null = null;
const paragraphs = (text: string) => text.split(/\n\s*\n/).map(p => `<p>${esc(p.trim())}</p>`).join('');
function facts(info: LibraryPedal): string {
  const weekly = weeklyOf(info), rows: [string, string][] = [];
  if (info.price !== null) rows.push(['Price', `${money(info.price)} <span>${forLoan(info) ? '(also the deposit to borrow it)' : info.status === 'pedalboard' ? '(to have one built for you)' : ''}</span>`]);
  if (info.price !== null && weekly !== null && forLoan(info)) {
    rows.push(['To borrow', `${money(weekly)} a week`]);
    rows.push(['Yours after', `${plural(capWeeks(info.price, weekly), 'week')} <span>(or sooner, if you decide to keep it)</span>`]);
  }
  if (info.power) rows.push(['Power', esc(info.power)]);
  return rows.length ? `<dl class="v-facts">${rows.map(([k, v]) => `<div><dt>${k}</dt><dd>${v}</dd></div>`).join('')}</dl>` : '';
}
/**
 * A pedal's pictures, one at a time: the main one first, the rest a swipe or an arrow away. The strip
 * scrolls sideways and snaps to each picture, so swiping needs no code; the arrows scroll it.
 */
let photoAt = 0;
/** On a card several builds share: what each photo's build is up to, said on the photo. */
const BUILD_STATUS = { available: 'Available', loan: 'Out on loan', pedalboard: 'On my pedalboard', sold: 'Sold' } as const;
const buildLabel = (info: LibraryPedal, status?: LibraryPedal['status']) =>
  info.builds > 1 && status && status !== 'available' ? `<span class="v-status ${status}">${BUILD_STATUS[status]}</span>` : '';
function gallery(info: LibraryPedal): string {
  const n = info.photos.length, name = esc(titleOf(info));
  if (!n) return '';
  return `<div class="v-gallery"><div class="v-photos"${n > 1 ? ' tabindex="0" aria-label="Photos: swipe or use the arrows"' : ''}>${info.photos.map((p, i) =>
    `<div class="v-slide"><span class="v-shot"><img src="${esc(p.full.src)}" width="${p.full.width}" height="${p.full.height}" alt="${name}${n > 1 ? `, photo ${i + 1} of ${n}` : ''}${p.status && p.status !== 'available' ? `, ${BUILD_STATUS[p.status].toLowerCase()}` : ''}"${i ? ' loading="lazy"' : ''}>${buildLabel(info, p.status)}</span></div>`).join('')}</div>` +
    (n > 1 ? `<button class="v-arrow prev" data-step="-1" aria-label="Previous photo">‹</button><button class="v-arrow next" data-step="1" aria-label="Next photo">›</button><span class="v-count" aria-hidden="true"></span>` : '') + '</div>';
}
const photoStrip = () => document.querySelector<HTMLElement>('#vDetailBody .v-photos');
function showPhoto(i: number, smooth = true): void {
  const strip = photoStrip(), n = shown?.info.photos.length ?? 0;
  if (!strip || !n) return;
  photoAt = ((i % n) + n) % n;   // past the last one comes back round to the first
  strip.scrollTo({ left: photoAt * strip.clientWidth, behavior: smooth ? 'smooth' : 'auto' });
  photoCount();
}
function photoCount(): void {
  const count = document.querySelector('#vDetailBody .v-count');
  if (count && shown) count.textContent = `${photoAt + 1} / ${shown.info.photos.length}`;
}
/** After the details are drawn: follow swipes, and stay on the picture that was showing. */
function wireGallery(): void {
  const strip = photoStrip();
  if (!strip) return;
  strip.addEventListener('scroll', () => {
    if (strip.clientWidth) { photoAt = Math.round(strip.scrollLeft / strip.clientWidth); photoCount(); }
  }, { passive: true });
  strip.addEventListener('keydown', e => {
    if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') { e.preventDefault(); showPhoto(photoAt + (e.key === 'ArrowRight' ? 1 : -1)); }
  });
  showPhoto(photoAt, false);
}
function renderDetails(): void {
  if (!shown) return;
  const { info, pedal } = shown, from = basedOn(info);
  $<HTMLElement>('#vDetailBody').innerHTML =
    `<div class="v-detail-top"><h2 id="vDetailName">${esc(titleOf(info))}</h2>${statusBadge(info)}</div>` +
    (from ? `<p class="v-based">Based on the ${esc(from)}</p>` : '') +
    `<div class="v-tags">${tags(info)}</div>` +
    gallery(info) +
    (info.builds > 1 ? `<p class="hint v-builds">I\u2019ve built ${info.builds} of these: flip through the photos to see each one.</p>` : '') +
    (info.summary ? `<p class="v-lead">${esc(info.summary)}</p>` : '') +
    (info.description ? paragraphs(info.description) : '') +
    (info.status === 'pedalboard' ? '<p class="v-note">This one lives on my own pedalboard. You can borrow it for a short while, but if you want one to keep I\u2019d rather build you one than give mine up.</p>'
      : !priced && !forLoan(info) ? '<p class="v-note">This one is out of stock. If you\u2019d like one, get in touch and I can build another.</p>'
      : !priced && info.status === 'loan' ? '<p class="v-note">This one is out on loan. Ask about it for when it\u2019s back, or I can build another.</p>' : '') +
    facts(info) +
    (info.substitutions.length ? `<h3>Where it differs from the original</h3><ul>${info.substitutions.map(x => `<li>${esc(x)}</li>`).join('')}</ul>` : '<p class="v-spec">✓ Built 100% to spec</p>') +
    (pedal && !pedal.broken ? '<h3>Its EQ curve</h3><canvas id="vDetailPlot"></canvas><p class="hint">With its knobs at noon. Tap Compare to turn them yourself.</p>' : '') +
    `<div class="v-card-actions">${info.status === 'sold' ? '<button class="primary" data-ask>Ask me to build one</button>' : '<button class="primary" data-ask>Ask about this pedal</button>'}${compareButton(shown)}</div>`;
  wireGallery();
  drawDetail();
}
function drawDetail(): void {
  const canvas = document.querySelector<HTMLCanvasElement>('#vDetailPlot'), pedal = shown?.pedal;
  if (!canvas || !pedal || !canvas.clientWidth) return;
  const mag = simulate(pedal.noon, [], FREQS, null).out.mag, [y0, y1] = magRange([mag]);
  drawPlot(canvas, { freqs: FREQS, fr: RANGE, y0, y1, step: (y1 - y0) > 48 ? 12 : 6, unit: '', series: [{ vals: mag, color: cssVar('--accent'), width: 2.2 }] });
}
/** The address of a pedal's own page (made at build time), shown while its details are open, so a copied
 *  link has its own title and picture. Back to the main page's when they close. */
const PEDAL_PATH = /^\/pedals\/([^/]+)\/?$/;
/** The main page's title (index.html's): a pedal's page starts with its own. */
const pageTitle = 'Rooted Audio Pedal Library - borrow pedals hand-built in Ottawa';
function setPath(path: string, title: string): void {
  document.title = title;
  const q = new URLSearchParams(location.search);
  q.delete('show');   // the path says which pedal now
  const search = q.toString().replace(/%2C/g, ',');
  try { history.replaceState(null, '', path + (search ? `?${search}` : '') + location.hash); } catch { /* e.g. opened as a file */ }
}
function showDetails(entry: Entry): void {
  shown = entry;
  setPath(`/pedals/${entry.info.slug}/`, `${titleOf(entry.info)} - Rooted Audio Pedal Library`);
  photoAt = 0;
  renderDetails();
  dlg.showModal();
  dlg.scrollTop = 0;
  showPhoto(0, false);
  drawDetail();
}
dlg.addEventListener('click', e => {
  const el = e.target as HTMLElement;
  // The dialog itself is only hit outside its content: on the backdrop.
  if (el === dlg || el.closest('[data-close]')) dlg.close();
  else if (el.closest('[data-step]')) showPhoto(photoAt + +el.closest<HTMLElement>('[data-step]')!.dataset.step!);
  else if (el.closest('[data-toggle]') && shown?.pedal) toggle(shown.pedal);
  else if (el.closest('[data-ask]') && shown) { const { info } = shown; dlg.close(); ask('try', info); }
});
dlg.addEventListener('close', () => { shown = null; setPath('/', pageTitle); });

/* ---------- The strip: the pedals in signal order ---------- */
const strip = $<HTMLElement>('#vStrip'), tabs = $<HTMLElement>('#vTabs');
const panels = new Map<Pedal, FrontPanel>();
/** On a phone only one pedal's controls show at a time: this one. */
let current: Pedal | null = null;
/** Wide enough to show every pedal's controls in a row. */
const roomy = matchMedia('(min-width: 720px)');
function setDoc(pedal: Pedal, doc: Schematic): void {
  pedal.doc = doc;
  pedal.ex = extract(doc);
  panels.get(pedal)?.sync(doc);
  schedule();
}
function renderStrip(): void {
  panels.clear();
  const n = board.slots.length;
  if (!board.slots.some(s => s.pedal === current)) current = board.slots[n - 1]?.pedal ?? null;
  tabs.hidden = n < 2;
  tabs.innerHTML = board.slots.map(({ pedal: p, on }, i) => `<button data-tab="${i}" aria-pressed="${p === current}"${on ? '' : ' class="off"'}>${esc(p.name)}</button>`).join('');
  strip.innerHTML = board.slots.map(({ pedal: p, on }, i) => `<div class="pb-pedal${on ? '' : ' off'}${p === current ? ' cur' : ''}" data-i="${i}">
        <div class="pb-top"><b class="pb-name" title="${esc(p.name)}">${esc(p.name)}</b>${p.broken ? '<span class="pb-issues error" title="This pedal’s schematic isn’t complete, so it can’t be shown yet.">✕ not ready</span>' : ''}
          <button class="pb-mv" data-mv="-1" ${i ? '' : 'disabled'} aria-label="Move earlier" title="Earlier in the chain">‹</button><button class="pb-mv" data-mv="1" ${i < n - 1 ? '' : 'disabled'} aria-label="Move later" title="Later in the chain">›</button>
          <button class="pb-x" data-remove aria-label="Take out of the comparison" title="Take out of the comparison">×</button></div>
        <div class="pb-knobs"></div>
        <div class="pb-bottom"><button class="pb-switch" data-switch aria-pressed="${on}" title="Footswitch: ${on ? 'on (click to bypass)' : 'bypassed (click to switch on)'}"><span class="pb-led"></span>${on ? 'On' : 'Bypassed'}</button>
          <button class="pb-reset" data-reset title="Put its knobs back at noon, and its switches as they were">Reset</button></div>
      </div>`).join('');
  board.slots.forEach(({ pedal }, i) => {
    const root = strip.querySelector<HTMLElement>(`.pb-pedal[data-i="${i}"] .pb-knobs`)!;
    const panel = initFrontPanel(root, { get doc() { return pedal.doc; }, preview: d => setDoc(pedal, d), commit: d => setDoc(pedal, d) });
    panels.set(pedal, panel);
    panel.sync(pedal.doc);
    if (!root.querySelector('.knob')) root.innerHTML = '<p class="hint">No controls.</p>';
  });
  $<HTMLElement>('#vEmpty').hidden = n > 0;
}
strip.addEventListener('click', e => {
  const el = e.target as HTMLElement, card = el.closest<HTMLElement>('.pb-pedal');
  if (!card) return;
  const i = +card.dataset.i!, slot = board.slots[i];
  if (el.closest('[data-switch]')) slot.on = !slot.on;
  else if (el.closest('[data-remove]')) board.slots.splice(i, 1);
  else if (el.closest('[data-reset]')) { setDoc(slot.pedal, slot.pedal.initial); return; }
  else if (el.closest('[data-mv]')) {
    const to = i + +el.closest<HTMLElement>('[data-mv]')!.dataset.mv!;
    if (to < 0 || to >= board.slots.length) return;
    board.slots.splice(to, 0, ...board.slots.splice(i, 1));
  } else return;
  changed();
});
tabs.addEventListener('click', e => {
  const b = (e.target as HTMLElement).closest<HTMLElement>('[data-tab]');
  if (!b) return;
  current = board.slots[+b.dataset.tab!].pedal;
  for (const [i, { pedal }] of board.slots.entries()) {
    tabs.children[i].setAttribute('aria-pressed', String(pedal === current));
    strip.children[i].classList.toggle('cur', pedal === current);
  }
});
/** The set of pedals, their order or their footswitches changed. */
function changed(): void { writeUrl(); renderLibrary(); renderDetails(); renderDock(); renderStrip(); schedule(); }

/* ---------- The panel the board lives in: open or closed ---------- */
const dockBar = $<HTMLButtonElement>('#vDockBar');
const dockOpen = () => document.body.classList.contains('cmp-open');
function renderDock(): void {
  const n = board.slots.length;
  $<HTMLElement>('#vDockTitle').textContent = n ? `Comparing ${plural(n, 'pedal')}` : 'Compare pedals';
  $<HTMLElement>('#vDockDo').textContent = dockOpen() ? 'Hide' : n ? 'Show the curves' : 'Show';
}
function setDock(open: boolean): void {
  document.body.classList.toggle('cmp-open', open);
  dockBar.setAttribute('aria-expanded', String(open));
  renderDock();
  if (open) draw();
}
dockBar.addEventListener('click', () => setDock(!dockOpen()));
// The page ends below the panel, however tall it is, so nothing is stuck behind it.
const dock = $<HTMLElement>('#compare');
new ResizeObserver(() => document.documentElement.style.setProperty('--dock-h', `${dock.offsetHeight}px`)).observe(dock);
// "Compare" in the top bar opens the panel: there is no section to scroll to.
document.addEventListener('click', e => {
  if (!(e.target as HTMLElement).closest('a[href="#compare"]')) return;
  e.preventDefault();
  setDock(true);
});

/* ---------- Response ---------- */
interface Line { label: string; color: string; mag: number[]; dash?: boolean }
let lines: Line[] = [], hoverF: number | null = null, rafId = 0;
const schedule = () => { cancelAnimationFrame(rafId); rafId = requestAnimationFrame(compute); };
const lineColor = (i: number, n: number) => {
  return `hsl(${Math.round(190 + 120 * (n > 1 ? i / (n - 1) : 0))}, 70%, ${isDark() ? 62 : 44}%)`;
};
const warn = (text: string) => `<span class="pb-warn">⚠ ${esc(text)}</span>`;

function compute(): void {
  const on = live(), msg = $('#vMsg');
  const notReady = board.slots.filter(s => s.on && s.pedal.broken).map(s => s.pedal.name);
  const notes = notReady.length ? warn(`${listNames(notReady)} ${notReady.length > 1 ? 'aren’t' : 'isn’t'} ready to be shown yet.`) : '';
  if (board.mode === 'compare') {
    lines = on.map((s, i) => ({ label: s.pedal.name, color: lineColor(i, on.length), mag: simulate(s.pedal.ex, [], FREQS, null).out.mag }));
    msg.innerHTML = (lines.length || !board.slots.length ? '' : 'Switch a pedal on to see its curve.') + notes;
  } else {
    const names = on.map(s => s.pedal.name);
    const joined = on.length ? joinStages(on.map(s => s.pedal.ex.netlist)) : { netlist: BYPASS, outputs: [] };
    const probes = joined.outputs.slice(0, -1).map((net, i) => ({ ref: `After ${names[i]}`, color: lineColor(i, on.length), net }));
    const res = simulate(fake(joined.netlist), probes, FREQS, null);
    lines = [
      ...($('#vStages').checked ? res.probes.map(p => ({ label: p.ref, color: p.color, mag: p.mag, dash: true })) : []),
      { label: 'All together', color: cssVar('--accent'), mag: res.out.mag },
    ];
    msg.innerHTML = (names.length || !board.slots.length ? '' : 'Everything is bypassed.') + notes;
  }
  msg.hidden = !msg.innerHTML;
  draw();
}
const cv = $<HTMLCanvasElement>('#vPlot');
/** The plot's dB scale, the same for every pedal and setting: a turn of a knob moves the curve, never the scale. */
const SCALE: [number, number] = [-30, 52];
function draw(): void {
  if (!lines.length) { cv.getContext('2d')?.clearRect(0, 0, cv.width, cv.height); $('#vLegend').innerHTML = ''; return; }
  if (!cv.clientWidth) return;   // the panel is closed: it is drawn when it opens
  const series: PlotSeries[] = lines.map(l => ({ vals: l.mag, color: l.color, width: l.dash ? 1.6 : 2.2, label: l.label, ...(l.dash ? { dash: [5, 3] } : {}) }));
  const [y0, y1] = SCALE;
  drawPlot(cv, { freqs: FREQS, fr: RANGE, y0, y1, step: 12, unit: '', hoverF, series });
  $('#vLegend').innerHTML = lines.map(l => `<span><span class="sw" style="background:${l.dash ? `repeating-linear-gradient(90deg, ${l.color} 0 4px, transparent 4px 7px)` : l.color}"></span>${esc(l.label)}</span>`).join('');
}
cv.addEventListener('pointermove', e => {
  const r = cv.getBoundingClientRect(), u = (e.clientX - r.left - PLOT_MARGIN.l) / (r.width - PLOT_MARGIN.l - PLOT_MARGIN.r);
  hoverF = u >= 0 && u <= 1 ? RANGE[0] * Math.pow(RANGE[1] / RANGE[0], u) : null;
  draw();
});
cv.addEventListener('pointerleave', () => { hoverF = null; draw(); });
new ResizeObserver(() => { draw(); drawDetail(); }).observe(cv);
themeBtn.addEventListener('click', () => {
  const theme: Theme = isDark() ? 'light' : 'dark';
  try { localStorage.setItem('theme', theme); } catch { /* not kept, then */ }
  setTheme(theme); schedule(); drawDetail();
});
systemDark.addEventListener('change', () => { if (!chosenTheme()) { setTheme(systemDark.matches ? 'dark' : 'light'); schedule(); drawDetail(); } });

/* ---------- Side by side / stacked, and sharing ---------- */
function renderMode(): void {
  $('#vStack').classList.toggle('active', board.mode === 'stack');
  $('#vCompare').classList.toggle('active', board.mode === 'compare');
  $<HTMLElement>('#vStagesL').hidden = board.mode === 'compare';
}
const setMode = (m: BoardMode) => { board.mode = m; renderMode(); writeUrl(); schedule(); };
$('#vStack').addEventListener('click', () => setMode('stack'));
$('#vCompare').addEventListener('click', () => setMode('compare'));
$('#vStages').addEventListener('change', () => schedule());
$('#vShare').addEventListener('click', async () => {
  const b = $<HTMLButtonElement>('#vShare');
  try { await navigator.clipboard.writeText(location.href); b.textContent = 'Link copied'; } catch { b.textContent = 'Copy it from the address bar'; }
  setTimeout(() => { b.textContent = 'Copy link'; }, 2000);
});

/* ---------- Getting in touch ---------- */
const form = $<HTMLFormElement>('#sForm'), wantEl = $<HTMLSelectElement>('#fWant'), formMsg = $<HTMLElement>('#sFormMsg');
const noteEl = form.querySelector<HTMLTextAreaElement>('textarea[name="note"]')!;
function renderForm(): void {
  const want = wantEl.value as Want;
  noteEl.placeholder = want === 'try' ? 'Which pedal, and when could you pick it up?' : want === 'mod' ? 'Which pedal is it, and what would you like done?' : '';
  formMsg.textContent = '';
}
wantEl.addEventListener('change', renderForm);
$('#sAskMod').addEventListener('click', () => ask('mod'));
/** Take the visitor to the form, set up for what they asked about: a pedal starts their message for them. */
function ask(want: Want, about?: LibraryPedal): void {
  wantEl.value = want;
  renderForm();
  if (about && !noteEl.value.trim()) {
    noteEl.value = about.status === 'sold' ? `I'd like to ask about having a ${titleOf(about)} built. ` : `I'd like to try the ${titleOf(about)}. `;
  }
  $<HTMLElement>('#contact').scrollIntoView();
  form.querySelector<HTMLInputElement>('input[name="name"]')!.focus({ preventScroll: true });
}
/* The spam check: Cloudflare Turnstile, loaded once the visitor starts on the form (not for every
   visit). Usually invisible; it shows a box to tick only when Cloudflare isn't sure. */
interface Turnstile { render(el: HTMLElement, options: Record<string, unknown>): string; reset(id?: string): void }
declare global { interface Window { turnstile?: Turnstile } }
let checkLoad: Promise<void> | null = null, widget = '', token = '', needsTick = false;
let tokenWait: { ok: (t: string) => void; fail: (e: Error) => void } | null = null;
function startCheck(): Promise<void> {
  return checkLoad ??= new Promise<void>((ok, fail) => {
    const script = document.createElement('script');
    script.src = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit';
    script.async = true;
    script.onload = () => {
      widget = window.turnstile!.render($<HTMLElement>('#sCheck'), {
        sitekey: site.turnstile, appearance: 'interaction-only', 'refresh-expired': 'auto',
        callback: (t: string) => { token = t; needsTick = false; tokenWait?.ok(t); tokenWait = null; },
        // Cloudflare wants a tick in its box: while a request waits on it, say so.
        'before-interactive-callback': () => { needsTick = true; if (tokenWait) formMsg.textContent = TICK; },
        'after-interactive-callback': () => { needsTick = false; },
        'expired-callback': () => { token = ''; },
        'error-callback': () => { token = ''; tokenWait?.fail(new Error('The spam check didn’t work in this browser.')); tokenWait = null; },
      });
      ok();
    };
    script.onerror = () => { checkLoad = null; script.remove(); fail(new Error('The spam check didn’t load.')); };
    document.head.append(script);
  });
}
const TICK = 'Tick the box above to show you’re a person, and your message will send.';
/** The check's token, waiting for it if the visitor was quicker than the check (or it wants a tick). */
async function checked(): Promise<string> {
  await startCheck();
  return token || new Promise<string>((ok, fail) => { tokenWait = { ok, fail }; });
}
form.addEventListener('focusin', () => { startCheck().catch(() => { /* tried again on sending */ }); });

/** Where to write instead, when the form can't send. */
const elsewhere = () => (links ? ` You can also write to me: ${links}.` : '');
const sendBtn = $<HTMLButtonElement>('#fSend');
form.addEventListener('submit', async e => {
  e.preventDefault();
  if (sendBtn.disabled) return;
  const data = Object.fromEntries([...new FormData(form)].map(([k, v]) => [k, String(v)]));
  // The same checks the Worker makes, so most mistakes are caught before anything is sent.
  const r = parse({ ...data, want: wantEl.value });
  if ('error' in r) { formMsg.textContent = r.error; return; }
  sendBtn.disabled = true;
  formMsg.textContent = !token && needsTick ? TICK : 'Sending…';
  try {
    const res = await fetch('/api/request', {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ ...data, want: wantEl.value, token: await checked() }),
    });
    const out = await res.json().catch(() => ({})) as { ok?: boolean; error?: string };
    if (res.ok && out.ok) {
      form.reset();
      renderForm();
      formMsg.textContent = 'Sent! Thanks: I’ll get back to you by e-mail.';
    } else {
      formMsg.innerHTML = esc(out.error ?? 'Your message couldn’t be sent just now.') + (res.status >= 500 || !out.error ? elsewhere() : '');
    }
  } catch (err) {
    formMsg.innerHTML = esc(err instanceof Error && /spam/.test(err.message) ? err.message : 'Your message couldn’t be sent just now.') + elsewhere();
  } finally {
    // A token is good for one request.
    token = '';
    if (widget) window.turnstile?.reset(widget);
    sendBtn.disabled = false;
  }
});
$<HTMLElement>('#sFormHint').textContent = 'Your message comes straight to me, and I’ll reply to the e-mail address you give.';
// The Marketplace profile, as another way to reach me.
const market = $<HTMLElement>('#sMarket');
if (/^https?:/.test(site.facebook)) market.innerHTML = `All rentals / purchases are arranged via email or through <a href="${esc(site.facebook)}" rel="noopener">my Facebook Marketplace profile</a>.`;
else market.remove();

// A pedal's own page (or an older ?show= link) opens with its details.
const show = entryOf.get(location.pathname.match(PEDAL_PATH)?.[1] ?? new URLSearchParams(location.search).get('show') ?? '');
readUrl();
renderMode();
renderForm();
// Closed until there is something in it: a link may bring a set of pedals to look at.
setDock(board.slots.length > 0);
changed();
if (show) showDetails(show);
