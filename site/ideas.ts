// Mock-ups of the library site's look (ideas.html): the library's own pedals, tags and EQ curves in
// three layouts, to choose between. Not part of the built site, and deliberately separate from viewer.ts.
import libraryPedals, { type LibraryPedal } from 'virtual:pedals';
import { isSilent } from '../src/builder/board';
import { parseProject } from '../src/builder/files';
import { simulate } from '../src/builder/sim';
import { freqGrid } from '../src/playground/analysis';
import { extract } from '../src/schematic/extract';
import type { Schematic } from '../src/schematic/types';
import { KIND, hasCurve, shape, spark } from './kinds';

const esc = (s: unknown): string =>
  String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]!));
const FREQS = freqGrid(20, 20000, 120);
/** Each pedal's response with every knob at noon (trimpots and switches as saved), or null without a schematic. */
const atNoon = (doc: Schematic): Schematic => ({
  ...doc,
  parts: doc.parts.map(p => ((p.kind === 'POT' || p.kind === 'RHEO') && !p.props?.trim ? { ...p, props: { ...p.props, turn: 0.5 } } : p)),
});
function curveOf(info: LibraryPedal): number[] | null {
  if (!info.project || !hasCurve(info.type)) return null;
  try {
    const mag = simulate(extract(atNoon(parseProject(JSON.stringify(info.project)).schematic)), [], FREQS, null).out.mag;
    if (isSilent(mag)) return null;
    return shape(mag);
  } catch { return null; }
}
interface Item { info: LibraryPedal; curve: number[] | null; words: string[] }
const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();
const title = (i: LibraryPedal) => i.alias || i.name;
const all: Item[] = libraryPedals.map(info => ({
  info, curve: curveOf(info),
  words: info.tags.filter(t => !same(t, info.type)),
}));
const count = (kind: string) => all.filter(it => it.info.type === kind).length;
/** Kinds with a curve first, then the rest; the fullest shelf first within each. */
const kinds = [...new Set(all.map(it => it.info.type))]
  .sort((a, b) => Number(hasCurve(b)) - Number(hasCurve(a)) || count(b) - count(a) || a.localeCompare(b));
const items = [...all].sort((a, b) =>
  kinds.indexOf(a.info.type) - kinds.indexOf(b.info.type) || title(a.info).localeCompare(title(b.info)));

/**
 * The band that holds a pedal's curve. A kind that has no use for a curve gets a line saying what it does
 * instead (`fill`, so cards in one list still line up), or no band at all.
 */
function band(it: Item, fill: boolean): string {
  if (it.curve) return `<div class="eq">${spark(it.curve)}</div>`;
  if (hasCurve(it.info.type)) return '<div class="eq"><div class="says">curve to come</div></div>';
  return fill ? `<div class="eq"><div class="says">${esc(KIND[it.info.type] ?? '')}</div></div>` : '';
}
const STATUS = { available: 'Available', loan: 'Out on loan', pedalboard: 'On my pedalboard', sold: 'Sold' } as const;
const based = (i: LibraryPedal) => (i.alias && i.alias !== i.name ? `<span class="based">Based on the ${esc(i.name)}</span>` : '');
const photo = (i: LibraryPedal) => (i.photos[0] ? `<img src="${esc(i.photos[0].thumb.src)}" alt="" loading="lazy">` : '');
const status = (i: LibraryPedal) => `<span class="st ${i.status}">${STATUS[i.status]}</span>`;
const words = (it: Item) => (it.words.length ? `<p class="words">${it.words.map(esc).join(' · ')}</p>` : '');
const kind = (it: Item, show: boolean) => (show && it.info.type ? `<span class="kindlab">${esc(it.info.type)}</span>` : '');

/** `mixed`: the card sits in a list of every kind, so it names its kind and always has a band. */
const CARD: Record<string, (it: Item, mixed: boolean) => string> = {
  // The curve in a band straight under the photo.
  tile: (it, mixed) => `<div class="tile"><div class="ph">${photo(it.info)}${status(it.info)}</div>${band(it, mixed)}
    <div class="t">${kind(it, mixed)}<h3>${esc(title(it.info))}</h3>${based(it.info)}${words(it)}</div></div>`,
  // The photo beside a bigger curve.
  row: (it, mixed) => `<div class="rowcard"><div class="ph">${photo(it.info)}</div>
    <div class="t">${kind(it, mixed)}<h3>${esc(title(it.info))}</h3>${based(it.info)}${status(it.info)}${words(it)}${band(it, mixed)}</div></div>`,
};

for (const list of document.querySelectorAll<HTMLElement>('[data-list]')) {
  const card = CARD[list.dataset.list!];
  // One list of everything, or a heading and a line of plain words for each kind.
  list.innerHTML = 'group' in list.dataset
    ? kinds.map(k => `<div class="group"><h2>${esc(k || 'Other')}</h2><p>${esc(KIND[k] ?? '')}</p>
        <div class="grid">${items.filter(it => it.info.type === k).map(it => card(it, false)).join('')}</div></div>`).join('')
    : items.map(it => card(it, true)).join('');
}
for (const n of document.querySelectorAll('[data-n]')) n.textContent = String(items.length);

const buttons = document.querySelectorAll<HTMLElement>('[data-idea]');
for (const b of buttons) b.addEventListener('click', () => {
  for (const x of buttons) x.setAttribute('aria-pressed', String(x === b));
  for (const s of document.querySelectorAll('.idea')) s.classList.toggle('on', s.id === b.dataset.idea);
  scrollTo(0, 0);
});
