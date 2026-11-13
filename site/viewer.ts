// The pedal library site: what the library is, the catalogue of pedals, a board to compare or stack them,
// and a request form. Read-only: knobs and switches change a pedal for this visit only, and the schematics
// themselves are never shown. Nothing a visitor types leaves the page except through their own e-mail app.
// The curves are the pedals alone: an ideal source and no load, so no guitar or amp colours them.
// The address keeps the board (?pedals=a,b&off=b&mode=stack) and can open a pedal (?show=a).
import '../src/styles.css';
import './viewer.css';
import libraryPedals, { site, type LibraryPedal } from 'virtual:pedals';
import logo from '../src/ui/logo/logo.svg?raw';
import { BYPASS, LOADING_DB, isSilent, loadingOf, pedalIssues, type BoardMode, type Loading } from '../src/builder/board';
import { parseProject } from '../src/builder/files';
import { initFrontPanel, type FrontPanel } from '../src/builder/frontpanel';
import { impedances, simulate } from '../src/builder/sim';
import { fmtEng } from '../src/core/units';
import { joinStages } from '../src/engine/chain';
import type { Netlist } from '../src/engine/netlist';
import { freqGrid } from '../src/playground/analysis';
import { extract, type Extraction } from '../src/schematic/extract';
import type { Schematic } from '../src/schematic/types';
import { PLOT_MARGIN, cssVar, drawPlot, magRange, type PlotSeries } from '../src/ui/plot';

const $ = <T extends HTMLElement = HTMLInputElement>(sel: string): T => document.querySelector(sel) as T;
const esc = (s: unknown): string =>
  String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]!));
const fmtDb = (x: number) => (isFinite(x) ? `${x >= 0 ? '+' : ''}${x.toFixed(1)} dB` : '—');
const listNames = (ns: string[]) => (ns.length > 1 ? `${ns.slice(0, -1).join(', ')} and ${ns[ns.length - 1]}` : ns[0] ?? '');
const plural = (n: number, one: string) => `${n} ${one}${n === 1 ? '' : 's'}`;
const RANGE: [number, number] = [20, 20000];
const FREQS = freqGrid(...RANGE, 300);

/* ---------- The library ---------- */
/** A pedal that has a schematic, so it can go on the board. */
interface Pedal {
  slug: string; name: string;
  /** As published, and as the visitor has set its knobs. */
  initial: Schematic; doc: Schematic;
  ex: Extraction;
  /** It can't be shown: its schematic has errors, or nothing gets from its input to its output. */
  broken: boolean;
}
/** A catalogue entry: every pedal has one, with or without a schematic. */
interface Entry { info: LibraryPedal; pedal: Pedal | null }
/** A pedal's own name if it has one (then what it is based on is said beside it), else what it is. */
const titleOf = (info: LibraryPedal) => info.alias || info.name;
const basedOn = (info: LibraryPedal) => (info.alias && info.name !== info.alias ? info.name : '');
const fake = (netlist: Netlist): Extraction => ({ netlist, pinNet: new Map(), nets: new Map(), issues: [] });
const isBroken = (ex: Extraction): boolean => pedalIssues(ex).errors.length > 0 || isSilent(simulate(ex, [], freqGrid(...RANGE, 40), null).out.mag);
function pedalOf(info: LibraryPedal): Pedal | null {
  if (!info.project) return null;
  try {
    const p = parseProject(JSON.stringify(info.project)), ex = extract(p.schematic);
    return { slug: info.slug, name: titleOf(info), initial: p.schematic, doc: p.schematic, ex, broken: isBroken(ex) };
  } catch (err) {
    console.warn(`${info.slug}: its schematic couldn't be read: ${(err as Error).message}`);
    return null;
  }
}
const STATUS = { available: 'Available', loan: 'Out on loan', sold: 'Sold' } as const;
const STATUS_ORDER = ['available', 'loan', 'sold'];
const entries: Entry[] = libraryPedals.map(info => ({ info, pedal: pedalOf(info) }))
  .sort((a, b) => STATUS_ORDER.indexOf(a.info.status) - STATUS_ORDER.indexOf(b.info.status) || titleOf(a.info).localeCompare(titleOf(b.info)));
const entryOf = new Map(entries.map(e => [e.info.slug, e]));
const bySlug = new Map(entries.flatMap(e => (e.pedal ? [[e.info.slug, e.pedal] as const] : [])));

/* ---------- Prices and fees ---------- */
const money = (x: number) => `$${Number.isInteger(x) ? x : x.toFixed(2)}`;
/** A week's fee at this price: a share of it, to the dollar. */
const feeAt = (price: number) => Math.max(1, Math.round(price * site.weekly_percent / 100));
const weeklyOf = (info: LibraryPedal): number | null => (info.price === null ? null : info.weekly ?? feeAt(info.price));
/** The week in which the fees reach the cap, and the pedal is the borrower's. */
const capWeeks = (price: number, weekly: number) => Math.ceil(price * site.cap_percent / 100 / weekly);

/* ---------- The page's fixed parts ---------- */
document.title = site.title;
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
const tags = (info: LibraryPedal) => [info.category, info.type].filter(Boolean).map(t => `<span class="v-tag">${esc(t)}</span>`).join('');
const statusBadge = (info: LibraryPedal) => `<span class="v-status ${info.status}">${STATUS[info.status]}</span>`;
function priceLine(info: LibraryPedal): string {
  const weekly = weeklyOf(info);
  if (info.price === null || weekly === null) return '';
  return `<p class="v-price"><b>${money(info.price)}</b>${info.status === 'sold' ? '' : ` <span>or ${money(weekly)} a week to borrow</span>`}</p>`;
}
const filters = { category: $<HTMLSelectElement>('#fCategory'), type: $<HTMLSelectElement>('#fType'), status: $<HTMLSelectElement>('#fStatus') };
for (const key of ['category', 'type'] as const) {
  const values = [...new Set(entries.map(e => e.info[key]).filter(Boolean))].sort((a, b) => a.localeCompare(b));
  filters[key].innerHTML = `<option value="">Any</option>${values.map(v => `<option>${esc(v)}</option>`).join('')}`;
}
const matches = (info: LibraryPedal) => (['category', 'type', 'status'] as const).every(k => !filters[k].value || info[k] === filters[k].value);
function renderLibrary(): void {
  const list = entries.filter(e => matches(e.info));
  $<HTMLElement>('#sCount').textContent = list.length === entries.length ? plural(entries.length, 'pedal') : `${list.length} of ${plural(entries.length, 'pedal')}`;
  libEl.innerHTML = list.length
    ? list.map(e => {
      const { info } = e, pic = info.photos[0]?.thumb, from = basedOn(info);
      return `<article class="v-card ${info.status}" data-slug="${esc(info.slug)}">
        <button class="v-photo" data-show aria-label="${esc(titleOf(info))}: details">${pic ? `<img src="${esc(pic.src)}" width="${pic.width}" height="${pic.height}" alt="" loading="lazy">` : '<span>No picture yet</span>'}${statusBadge(info)}</button>
        <div class="v-card-body">
          <h3>${esc(titleOf(info))}</h3>
          ${from ? `<p class="v-based">Based on the ${esc(from)}</p>` : ''}
          <div class="v-tags">${tags(info)}</div>
          ${info.summary ? `<p class="v-summary">${esc(info.summary)}</p>` : ''}
          ${priceLine(info)}
          <div class="v-card-actions"><button class="primary" data-show>Details</button>${compareButton(e)}</div>
        </div>
      </article>`;
    }).join('')
    : `<p class="hint">${entries.length ? 'No pedals match those filters.' : 'No pedals yet.'}</p>`;
}
for (const sel of Object.values(filters)) sel.addEventListener('change', renderLibrary);
function toggle(pedal: Pedal): void {
  const i = board.slots.findIndex(s => s.pedal === pedal);
  if (i >= 0) board.slots.splice(i, 1); else board.slots.push({ pedal, on: true });
  changed();
}
libEl.addEventListener('click', e => {
  const el = e.target as HTMLElement, entry = entryOf.get(el.closest<HTMLElement>('[data-slug]')?.dataset.slug ?? '');
  if (!entry) return;
  if (el.closest('[data-toggle]') && entry.pedal) toggle(entry.pedal);
  else if (el.closest('[data-show]')) showDetails(entry);
});
// On a phone the comparison is well below the cards: say that something was added, and where.
const tray = document.createElement('a');
tray.className = 's-tray';
tray.href = '#compare';
document.body.append(tray);
function renderTray(): void {
  const n = board.slots.length;
  tray.hidden = !n;
  tray.textContent = `Comparing ${plural(n, 'pedal')} · see the curves ↓`;
}
new IntersectionObserver(([x]) => tray.classList.toggle('there', x.isIntersecting)).observe($<HTMLElement>('#compare'));

/* ---------- A pedal's details ---------- */
const dlg = $<HTMLDialogElement>('#vDetail');
let shown: Entry | null = null;
const paragraphs = (text: string) => text.split(/\n\s*\n/).map(p => `<p>${esc(p.trim())}</p>`).join('');
function facts(info: LibraryPedal): string {
  const weekly = weeklyOf(info), rows: [string, string][] = [];
  if (info.price !== null) rows.push(['Price', `${money(info.price)} <span>(also the deposit to borrow it)</span>`]);
  if (info.price !== null && weekly !== null && info.status !== 'sold') {
    rows.push(['To borrow', `${money(weekly)} a week`]);
    rows.push(['Yours after', `${plural(capWeeks(info.price, weekly), 'week')} <span>(or sooner, if you decide to keep it)</span>`]);
  }
  if (info.power) rows.push(['Power', esc(info.power)]);
  return rows.length ? `<dl class="v-facts">${rows.map(([k, v]) => `<div><dt>${k}</dt><dd>${v}</dd></div>`).join('')}</dl>` : '';
}
function renderDetails(): void {
  if (!shown) return;
  const { info, pedal } = shown, from = basedOn(info);
  $<HTMLElement>('#vDetailBody').innerHTML =
    `<div class="v-detail-top"><h2 id="vDetailName">${esc(titleOf(info))}</h2>${statusBadge(info)}</div>` +
    (from ? `<p class="v-based">Based on the ${esc(from)}</p>` : '') +
    `<div class="v-tags">${tags(info)}</div>` +
    (info.photos.length ? `<div class="v-photos">${info.photos.map(p => `<img src="${esc(p.full.src)}" width="${p.full.width}" height="${p.full.height}" alt="${esc(titleOf(info))}" loading="lazy">`).join('')}</div>` : '') +
    (info.summary ? `<p class="v-lead">${esc(info.summary)}</p>` : '') +
    (info.description ? paragraphs(info.description) : '') +
    facts(info) +
    (info.substitutions.length ? `<h3>Where it differs from the original</h3><ul>${info.substitutions.map(x => `<li>${esc(x)}</li>`).join('')}</ul>` : '') +
    (pedal && !pedal.broken ? '<h3>Its EQ curve</h3><canvas id="vDetailPlot"></canvas><p class="hint">With its knobs at their saved settings. Tap Compare to turn them yourself.</p>' : '') +
    `<div class="v-card-actions">${info.status === 'sold' ? '' : '<button class="primary" data-ask>Ask about this pedal</button>'}${compareButton(shown)}</div>`;
  drawDetail();
}
function drawDetail(): void {
  const canvas = document.querySelector<HTMLCanvasElement>('#vDetailPlot'), pedal = shown?.pedal;
  if (!canvas || !pedal || !canvas.clientWidth) return;
  const mag = simulate(pedal.ex, [], FREQS, null).out.mag, [y0, y1] = magRange([mag]);
  drawPlot(canvas, { freqs: FREQS, fr: RANGE, y0, y1, step: (y1 - y0) > 48 ? 12 : 6, unit: '', series: [{ vals: mag, color: cssVar('--accent'), width: 2.2 }] });
}
function showDetails(entry: Entry): void {
  shown = entry;
  renderDetails();
  dlg.showModal();
  dlg.scrollTop = 0;
  drawDetail();
}
dlg.addEventListener('click', e => {
  const el = e.target as HTMLElement;
  // The dialog itself is only hit outside its content: on the backdrop.
  if (el === dlg || el.closest('[data-close]')) dlg.close();
  else if (el.closest('[data-toggle]') && shown?.pedal) toggle(shown.pedal);
  else if (el.closest('[data-ask]') && shown) { const { info } = shown; dlg.close(); ask(info.status === 'available' ? 'borrow' : 'other', info.slug); }
});
dlg.addEventListener('close', () => { shown = null; });

/* ---------- The strip: the pedals in signal order ---------- */
const strip = $<HTMLElement>('#vStrip');
const panels = new Map<Pedal, FrontPanel>();
function setDoc(pedal: Pedal, doc: Schematic): void {
  pedal.doc = doc;
  pedal.ex = extract(doc);
  panels.get(pedal)?.sync(doc);
  schedule();
}
function renderStrip(): void {
  panels.clear();
  const n = board.slots.length;
  strip.innerHTML = board.slots.map(({ pedal: p, on }, i) => `<div class="pb-pedal${on ? '' : ' off'}" data-i="${i}">
        <div class="pb-top"><b class="pb-name" title="${esc(p.name)}">${esc(p.name)}</b>${p.broken ? '<span class="pb-issues error" title="This pedal’s schematic isn’t complete, so it can’t be shown yet.">✕ not ready</span>' : ''}
          <button class="pb-mv" data-mv="-1" ${i ? '' : 'disabled'} aria-label="Move earlier" title="Earlier in the chain">‹</button><button class="pb-mv" data-mv="1" ${i < n - 1 ? '' : 'disabled'} aria-label="Move later" title="Later in the chain">›</button>
          <button class="pb-x" data-remove aria-label="Take out of the comparison" title="Take out of the comparison">×</button></div>
        <div class="pb-knobs"></div>
        <div class="pb-bottom"><button class="pb-switch" data-switch aria-pressed="${on}" title="Footswitch: ${on ? 'on (click to bypass)' : 'bypassed (click to switch on)'}"><span class="pb-led"></span>${on ? 'On' : 'Bypassed'}</button>
          <button class="pb-reset" data-reset title="Put its knobs and switches back as they were">Reset</button></div>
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
/** The set of pedals, their order or their footswitches changed. */
function changed(): void { writeUrl(); renderLibrary(); renderDetails(); renderTray(); renderStrip(); schedule(); }

/* ---------- Response ---------- */
interface Line { label: string; color: string; mag: number[]; dash?: boolean }
let lines: Line[] = [], hoverF: number | null = null, rafId = 0;
const schedule = () => { cancelAnimationFrame(rafId); rafId = requestAnimationFrame(compute); };
const lineColor = (i: number, n: number) => {
  const dark = matchMedia('(prefers-color-scheme: dark)').matches;
  return `hsl(${Math.round(190 + 120 * (n > 1 ? i / (n - 1) : 0))}, 70%, ${dark ? 62 : 44}%)`;
};
const k1 = (f: number) => { let k = 0; for (let i = 1; i < FREQS.length; i++) if (Math.abs(Math.log(FREQS[i] / f)) < Math.abs(Math.log(FREQS[k] / f))) k = i; return k; };
const at = (v: number[], f: number) => fmtDb(v[k1(f)]);
const warn = (text: string) => `<span class="pb-warn">⚠ ${esc(text)}</span>`;

function loadingNote(l: Loading): string {
  const db = (x: number) => `${x >= 0 ? '+' : '−'}${Math.abs(x).toFixed(1)} dB`;
  return `In this order ${l.to} loads ${l.from}'s output (${fmtEng(l.zin, 'Ω')} input on a ${fmtEng(l.zout, 'Ω')} output): ${db(l.at1k)} at 1 kHz.` +
    (l.spread >= LOADING_DB ? ` It changes the tone too, most at ${fmtEng(l.worstF, 'Hz')} (${db(l.worst)}).` : '') + ' Try them the other way round.';
}
/** Pedals whose input drags down the previous pedal's output (see the app's pedalboard). */
function loadings(on: Slot[], after: number[][]): Loading[] {
  const out: Loading[] = [];
  for (let k = 0; k + 1 < on.length; k++) {
    const { netlist } = joinStages(on.slice(0, k + 1).map(s => s.pedal.ex.netlist));
    const unloaded = simulate(fake(netlist), [], FREQS, null).out.mag;
    const from = on[k].pedal, to = on[k + 1].pedal;
    const l = loadingOf(from.name, to.name, FREQS, after[k], unloaded, impedances(from.ex, 1000).zout, impedances(to.ex, 1000).zin);
    if (l) out.push(l);
  }
  return out;
}
function compute(): void {
  const on = live(), msg = $('#vMsg');
  const notReady = board.slots.filter(s => s.on && s.pedal.broken).map(s => s.pedal.name);
  const notes = notReady.length ? warn(`${listNames(notReady)} ${notReady.length > 1 ? 'aren’t' : 'isn’t'} ready to be shown yet.`) : '';
  if (board.mode === 'compare') {
    lines = on.map((s, i) => ({ label: s.pedal.name, color: lineColor(i, on.length), mag: simulate(s.pedal.ex, [], FREQS, null).out.mag }));
    msg.innerHTML = (lines.length ? `Each pedal on its own: ${lines.map(l => `${esc(l.label)} ${at(l.mag, 1000)} at 1 kHz`).join(' · ')}.` : board.slots.length ? 'Switch a pedal on to see its curve.' : '') + notes;
  } else {
    const names = on.map(s => s.pedal.name);
    const joined = on.length ? joinStages(on.map(s => s.pedal.ex.netlist)) : { netlist: BYPASS, outputs: [] };
    const probes = joined.outputs.slice(0, -1).map((net, i) => ({ ref: `After ${names[i]}`, color: lineColor(i, on.length), net }));
    const res = simulate(fake(joined.netlist), probes, FREQS, null);
    lines = [
      ...($('#vStages').checked ? res.probes.map(p => ({ label: p.ref, color: p.color, mag: p.mag, dash: true })) : []),
      { label: 'All together', color: cssVar('--accent'), mag: res.out.mag },
    ];
    const route = names.length ? names.map(esc).join(' → ') : 'Everything bypassed';
    msg.innerHTML = `${route}. Output: ${at(res.out.mag, 100)} at 100 Hz · ${at(res.out.mag, 1000)} at 1 kHz · ${at(res.out.mag, 5000)} at 5 kHz.` +
      notes + loadings(on, res.probes.map(p => p.mag)).map(l => warn(loadingNote(l))).join('');
  }
  draw();
}
const cv = $<HTMLCanvasElement>('#vPlot');
function draw(): void {
  if (!lines.length) { cv.getContext('2d')?.clearRect(0, 0, cv.width, cv.height); $('#vLegend').innerHTML = ''; return; }
  const series: PlotSeries[] = lines.map(l => ({ vals: l.mag, color: l.color, width: l.dash ? 1.6 : 2.2, label: l.label, ...(l.dash ? { dash: [5, 3] } : {}) }));
  const [y0, y1] = magRange(series.map(s => s.vals));
  drawPlot(cv, { freqs: FREQS, fr: RANGE, y0, y1, step: (y1 - y0) > 48 ? 12 : 6, unit: '', hoverF, series });
  $('#vLegend').innerHTML = lines.map(l => `<span><span class="sw" style="background:${l.dash ? `repeating-linear-gradient(90deg, ${l.color} 0 4px, transparent 4px 7px)` : l.color}"></span>${esc(l.label)}</span>`).join('');
}
cv.addEventListener('pointermove', e => {
  const r = cv.getBoundingClientRect(), u = (e.clientX - r.left - PLOT_MARGIN.l) / (r.width - PLOT_MARGIN.l - PLOT_MARGIN.r);
  hoverF = u >= 0 && u <= 1 ? RANGE[0] * Math.pow(RANGE[1] / RANGE[0], u) : null;
  draw();
});
cv.addEventListener('pointerleave', () => { hoverF = null; draw(); });
new ResizeObserver(() => { draw(); drawDetail(); }).observe(cv);
matchMedia('(prefers-color-scheme: dark)').addEventListener('change', () => { schedule(); drawDetail(); });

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
type Want = 'borrow' | 'buy' | 'mod' | 'other';
const WANT: Record<Want, string> = { borrow: 'Borrow a pedal', buy: 'Buy a pedal', mod: 'A mod or repair', other: 'A question' };
const form = $<HTMLFormElement>('#sForm'), wantEl = $<HTMLSelectElement>('#fWant'), formMsg = $<HTMLElement>('#sFormMsg');
const forRequest = entries.filter(e => e.info.status !== 'sold');
$<HTMLElement>('#fPedals').innerHTML = forRequest.map(e =>
  `<label><input type="checkbox" name="pedal" value="${esc(e.info.slug)}"> ${esc(titleOf(e.info))}${e.info.status === 'loan' ? ' <span class="hint">(out on loan)</span>' : ''}</label>`).join('');
function renderForm(): void {
  const want = wantEl.value as Want, pedals = want === 'borrow' || want === 'buy';
  $<HTMLElement>('#fPedalsSet').hidden = !pedals || !forRequest.length;
  $<HTMLElement>('#fWhenL').hidden = !pedals;
  $<HTMLElement>('#fNoteLabel').textContent = want === 'mod' ? 'Which pedal is it, and what would you like done?' : want === 'other' ? 'Your question' : 'Anything else?';
  formMsg.textContent = '';
}
wantEl.addEventListener('change', renderForm);
/** Take the visitor to the form, set up for what they asked about. */
function ask(want: Want, slug?: string): void {
  wantEl.value = want;
  renderForm();
  if (slug) for (const box of form.querySelectorAll<HTMLInputElement>('input[name="pedal"]')) if (box.value === slug) box.checked = true;
  $<HTMLElement>('#contact').scrollIntoView();
  form.querySelector<HTMLInputElement>('input[name="name"]')!.focus({ preventScroll: true });
}
document.addEventListener('click', e => {
  const b = (e.target as HTMLElement).closest<HTMLElement>('main [data-ask]');
  if (b) ask(b.dataset.ask as Want);
});
/** The request as plain text, or what is missing from it. */
function request(): { subject: string; body: string } | { missing: string } {
  const data = new FormData(form), get = (k: string) => String(data.get(k) ?? '').trim();
  const want = wantEl.value as Want, pedals = want === 'borrow' || want === 'buy';
  const picked = pedals ? data.getAll('pedal').map(s => entryOf.get(String(s))).filter((e): e is Entry => !!e) : [];
  if (!get('name')) return { missing: 'Add your name.' };
  if (!get('contact')) return { missing: 'Add an e-mail address or phone number so I can reply.' };
  if (pedals && forRequest.length && !picked.length) return { missing: 'Pick at least one pedal.' };
  if (!pedals && !get('note')) return { missing: want === 'mod' ? 'Say which pedal it is and what you would like done.' : 'Add your question.' };
  const body = [
    `Name: ${get('name')}`,
    `Reach me at: ${get('contact')}`,
    `I'd like: ${WANT[want]}`,
    ...(picked.length ? [`Pedal${picked.length > 1 ? 's' : ''}: ${picked.map(e => titleOf(e.info)).join(', ')}`] : []),
    ...(pedals && get('when') ? [`Pick-up: ${get('when')}`] : []),
    ...(get('note') ? ['', get('note')] : []),
  ].join('\n');
  return { subject: `Pedal library: ${WANT[want].toLowerCase()} (${get('name')})`, body };
}
form.addEventListener('submit', e => {
  e.preventDefault();
  const r = request();
  if ('missing' in r) { formMsg.textContent = r.missing; return; }
  formMsg.textContent = 'Your e-mail app should open with the request filled in: check it over and press send.';
  location.href = `mailto:${site.email}?subject=${encodeURIComponent(r.subject)}&body=${encodeURIComponent(r.body)}`;
});
$('#fCopy').addEventListener('click', async () => {
  const r = request();
  if ('missing' in r) { formMsg.textContent = r.missing; return; }
  try { await navigator.clipboard.writeText(r.body); formMsg.textContent = 'Copied: paste it into a message to me.'; }
  catch { formMsg.textContent = 'Couldn’t copy it here; please write to me directly.'; }
});
$<HTMLElement>('#fSend').hidden = !site.email;
$<HTMLElement>('#sFormHint').innerHTML = site.email
  ? `Nothing is sent from this page: it opens your own e-mail app. No e-mail app on this device? Copy the request and send it to ${links || esc(site.email)}.`
  : `Nothing is sent from this page. Copy your request and send it to me${links ? ` here: ${links}` : ' (contact details are coming soon)'}.`;

const show = entryOf.get(new URLSearchParams(location.search).get('show') ?? '');
readUrl();
renderMode();
renderForm();
changed();
if (show) showDetails(show);
