// The pedal library site's pedalboard: the pedals in site/pedals/, to compare or stack. Read-only: knobs
// and switches change a pedal for this visit only, and the schematics themselves are never shown.
// The curves are the pedals alone: an ideal source and no load, so no guitar or amp colours them.
// The address keeps the board (?pedals=a,b&off=b&mode=stack), so other pages can link to a pedal.
import '../src/styles.css';
import './viewer.css';
import libraryPedals, { type LibraryPedal } from 'virtual:pedals';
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
const fake = (netlist: Netlist): Extraction => ({ netlist, pinNet: new Map(), nets: new Map(), issues: [] });
const isBroken = (ex: Extraction): boolean => pedalIssues(ex).errors.length > 0 || isSilent(simulate(ex, [], freqGrid(...RANGE, 40), null).out.mag);
function pedalOf(info: LibraryPedal): Pedal | null {
  if (!info.project) return null;
  try {
    const p = parseProject(JSON.stringify(info.project)), ex = extract(p.schematic);
    return { slug: info.slug, name: info.name, initial: p.schematic, doc: p.schematic, ex, broken: isBroken(ex) };
  } catch (err) {
    console.warn(`${info.slug}: its schematic couldn't be read: ${(err as Error).message}`);
    return null;
  }
}
const entries: Entry[] = libraryPedals.map(info => ({ info, pedal: pedalOf(info) })).sort((a, b) => a.info.name.localeCompare(b.info.name));
const entryOf = new Map(entries.map(e => [e.info.slug, e]));
const bySlug = new Map(entries.flatMap(e => (e.pedal ? [[e.info.slug, e.pedal] as const] : [])));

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
  try { history.replaceState(null, '', text ? `?${text}` : location.pathname); } catch { /* e.g. opened as a file */ }
}
/** Pedals that are on and can be simulated. */
const live = () => board.slots.filter(s => s.on && !s.pedal.broken);

/* ---------- The catalogue ---------- */
const libEl = $<HTMLElement>('#vLibrary');
const onBoard = (p: Pedal | null) => !!p && board.slots.some(s => s.pedal === p);
const boardButton = (e: Entry) => (e.pedal
  ? `<button data-toggle aria-pressed="${onBoard(e.pedal)}">${onBoard(e.pedal) ? '✓ On the board' : '+ Add to the board'}</button>`
  : '<span class="hint">No curves yet</span>');
const typeTag = (info: LibraryPedal) => (info.type ? `<span class="v-type">${esc(info.type)}</span>` : '');
function renderLibrary(): void {
  libEl.innerHTML = entries.length
    ? entries.map(e => {
      const { info } = e, pic = info.photos[0]?.thumb;
      return `<article class="v-card" data-slug="${esc(info.slug)}">
        <button class="v-photo" data-show aria-label="${esc(info.name)}: details">${pic ? `<img src="${esc(pic.src)}" width="${pic.width}" height="${pic.height}" alt="" loading="lazy">` : '<span>No picture yet</span>'}</button>
        <div class="v-card-body">
          <div class="v-card-top"><h3>${esc(info.name)}</h3>${typeTag(info)}</div>
          ${info.summary ? `<p>${esc(info.summary)}</p>` : ''}
          <div class="v-card-actions">${boardButton(e)}<button class="link" data-show>Details</button></div>
        </div>
      </article>`;
    }).join('')
    : '<p class="hint">No pedals yet.</p>';
}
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

/* ---------- A pedal's details ---------- */
const dlg = $<HTMLDialogElement>('#vDetail');
let shown: Entry | null = null;
const paragraphs = (text: string) => text.split(/\n\s*\n/).map(p => `<p>${esc(p.trim())}</p>`).join('');
function renderDetails(): void {
  if (!shown) return;
  const { info } = shown;
  $<HTMLElement>('#vDetailBody').innerHTML =
    `<div class="v-detail-top"><h2 id="vDetailName">${esc(info.name)}</h2>${typeTag(info)}</div>` +
    (info.photos.length ? `<div class="v-photos">${info.photos.map(p => `<img src="${esc(p.full.src)}" width="${p.full.width}" height="${p.full.height}" alt="${esc(info.name)}" loading="lazy">`).join('')}</div>` : '') +
    (info.summary ? `<p class="v-lead">${esc(info.summary)}</p>` : '') +
    (info.description ? paragraphs(info.description) : '') +
    (info.substitutions.length ? `<h3>Where it differs from the original</h3><ul>${info.substitutions.map(x => `<li>${esc(x)}</li>`).join('')}</ul>` : '') +
    `<div class="v-card-actions">${boardButton(shown)}</div>`;
}
function showDetails(entry: Entry): void {
  shown = entry;
  renderDetails();
  dlg.showModal();
  dlg.scrollTop = 0;
}
dlg.addEventListener('click', e => {
  const el = e.target as HTMLElement;
  // The dialog itself is only hit outside its content: on the backdrop.
  if (el === dlg || el.closest('[data-close]')) dlg.close();
  else if (el.closest('[data-toggle]') && shown?.pedal) toggle(shown.pedal);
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
          <button class="pb-x" data-remove aria-label="Take off the board" title="Take off the board">×</button></div>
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
function changed(): void { writeUrl(); renderLibrary(); renderDetails(); renderStrip(); schedule(); }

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
      { label: 'Board output', color: cssVar('--accent'), mag: res.out.mag },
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
new ResizeObserver(() => draw()).observe(cv);
matchMedia('(prefers-color-scheme: dark)').addEventListener('change', () => schedule());

/* ---------- Compare / stack, and sharing ---------- */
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

readUrl();
renderMode();
changed();
