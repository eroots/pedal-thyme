// Veroboard drawing (seen from the component side, strips left to right): copper strips, cuts, links,
// parts with their references, values and pin labels, and the off-board pads labelled at the strip ends.
// Holes are on a 0.1" (2.54 mm) pitch, so the SVG prints at true size.
import { footprint, type Board, type Hole } from './board';
import type { BoardSpec, SpecItem } from './spec';

const P = 20; // drawing units per hole (0.1")
const MM_PER_UNIT = 2.54 / P;

export interface VeroDrawOptions {
  /** Draw the parts (false: the strips, cuts and links only, for cutting the board). */
  parts?: boolean;
}

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
/** Row letters A–Z, then AA, AB …; columns are numbered from 1. */
export const rowName = (r: number): string => (r < 26 ? String.fromCharCode(65 + r) : rowName(Math.floor(r / 26) - 1) + String.fromCharCode(65 + (r % 26)));
export const holeName = (h: Hole): string => `${rowName(h[1])}${h[0] + 1}`;

const PAD_COLORS: [RegExp, string][] = [[/^Input/, '#2e9e44'], [/^Output/, '#2e9e44'], [/^Ground/, '#222'], [/V\b|^9V|^V\d/, '#d33']];
const padColor = (label: string) => PAD_COLORS.find(([re]) => re.test(label))?.[1] ?? '#3466c2';

export function veroSvg(spec: BoardSpec, b: Board, opt: VeroDrawOptions = {}): { svg: string; width: number; height: number; widthMm: number; heightMm: number } {
  const showParts = opt.parts !== false;
  const pads = spec.items.map((it, i) => ({ it, pl: b.places[i] })).filter(p => p.it.shape === 'pad');
  const textW = (s: string) => s.length * 6.2 + 8;
  const leftW = Math.max(30, ...pads.filter(p => p.pl.x === 0).map(p => textW(p.it.ref) + 26));
  const rightW = Math.max(30, ...pads.filter(p => p.pl.x !== 0).map(p => textW(p.it.ref) + 26));
  const ML = leftW + 14, MT = 34, W = ML + b.cols * P + rightW + 14, H = MT + b.rows * P + 16;
  const cx = (c: number) => ML + c * P + P / 2, cy = (r: number) => MT + r * P + P / 2;
  const o: string[] = [];

  // Board, strips, holes, grid names.
  o.push(`<rect x="${ML - 4}" y="${MT - 4}" width="${b.cols * P + 8}" height="${b.rows * P + 8}" rx="3" fill="#f3e6bf" stroke="#c9b27a"/>`);
  // Row letters beside the board, on whichever side has no pad on that row.
  const padRow = (r: number, left: boolean) => pads.some(p => p.pl.y === r && (p.pl.x === 0) === left);
  for (let r = 0; r < b.rows; r++) {
    o.push(`<rect x="${ML}" y="${cy(r) - P * 0.36}" width="${b.cols * P}" height="${P * 0.72}" rx="2" fill="#e1a46a"/>`);
    if (!padRow(r, true)) o.push(`<text class="vg" x="${ML - 8}" y="${cy(r) + 3.5}" text-anchor="end">${rowName(r)}</text>`);
    else if (!padRow(r, false)) o.push(`<text class="vg" x="${ML + b.cols * P + 8}" y="${cy(r) + 3.5}">${rowName(r)}</text>`);
  }
  for (let c = 0; c < b.cols; c++) o.push(`<text class="vg" x="${cx(c)}" y="${MT - 10}" text-anchor="middle">${c + 1}</text>`);
  for (let r = 0; r < b.rows; r++) for (let c = 0; c < b.cols; c++) o.push(`<circle cx="${cx(c)}" cy="${cy(r)}" r="2.4" fill="#7a4b22"/>`);
  for (const [c, r] of b.cuts) o.push(`<rect x="${cx(c) - 7}" y="${cy(r) - 7}" width="14" height="14" fill="#e02020"/><circle cx="${cx(c)}" cy="${cy(r)}" r="2.6" fill="#fff"/>`);

  // Pads: a wire off the end of the strip, labelled.
  for (const { it, pl } of pads) {
    const left = pl.x === 0, x = cx(pl.x), y = cy(pl.y), x2 = left ? ML - 18 : ML + b.cols * P + 18, col = padColor(it.ref);
    o.push(`<line x1="${x}" y1="${y}" x2="${x2}" y2="${y}" stroke="${col}" stroke-width="5" stroke-linecap="round"/>`);
    o.push(`<circle cx="${x}" cy="${y}" r="3" fill="#ddd" stroke="#555"/>`);
    o.push(`<text class="vp" x="${left ? x2 - 6 : x2 + 6}" y="${y + 4}" text-anchor="${left ? 'end' : 'start'}">${esc(it.ref)}</text>`);
  }
  // Links.
  for (const l of b.links) {
    o.push(`<line x1="${cx(l.a[0])}" y1="${cy(l.a[1])}" x2="${cx(l.b[0])}" y2="${cy(l.b[1])}" stroke="#8d949b" stroke-width="3.2" stroke-linecap="round"/>`);
    for (const h of [l.a, l.b]) o.push(`<circle cx="${cx(h[0])}" cy="${cy(h[1])}" r="2.6" fill="#555"/>`);
  }
  if (!showParts) {
    // Chip outlines help find the place when cutting.
    spec.items.forEach((it, i) => { if (it.shape === 'dip8') o.push(chip(it, b.places[i], cx, cy, false)); });
  } else {
    const labels = new Labels();
    for (const [c, r] of b.cuts) labels.obstacle([cx(c) - 7, cy(r) - 7, cx(c) + 7, cy(r) + 7]);
    for (const l of b.links) for (const h of [l.a, l.b]) labels.hole(cx(h[0]), cy(h[1]));
    spec.items.forEach((it, i) => { for (const h of footprint(it, b.places[i]).leads) labels.hole(cx(h[0]), cy(h[1])); });
    spec.items.forEach((it, i) => { if (it.shape !== 'pad') o.push(part(it, footprint(it, b.places[i]).leads, b.places[i], cx, cy, labels)); });
    o.push(labels.render());
  }

  const style = '<style>.vg{font:9px sans-serif;fill:#8a7a55}.vp{font:600 11px sans-serif;fill:#222}.vr{font:600 9px sans-serif}.vv{font:8.5px sans-serif}.vl{font:700 8px sans-serif;fill:#111}</style>';
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H}" width="${W}" height="${H}"><rect width="${W}" height="${H}" fill="#fff"/>${style}${o.join('')}</svg>`;
  return { svg, width: W, height: H, widthMm: W * MM_PER_UNIT, heightMm: H * MM_PER_UNIT };
}

type C = (n: number) => number;
type Box = [number, number, number, number];
type Anchor = 'start' | 'middle' | 'end';

/**
 * Part labels, placed last: each tries its candidate spots in turn and takes the first that is clear of
 * part bodies, leads, cuts and the labels already placed (or the least crowded one).
 */
class Labels {
  private items: { html: string; cls: string; w: number; cands: [number, number, Anchor][] }[] = [];
  private boxes: Box[] = [];
  obstacle(b: Box): void { this.boxes.push(b); }
  hole(x: number, y: number, r = 3.5): void { this.boxes.push([x - r, y - r, x + r, y + r]); }
  add(html: string, chars: number, cls: string, cands: [number, number, Anchor][]): void { this.items.push({ html, cls, w: chars * 5.3 + 2, cands }); }
  render(): string {
    const out: string[] = [], placed: Box[] = [];
    const boxOf = (x: number, y: number, a: Anchor, w: number): Box => { const x0 = a === 'start' ? x : a === 'end' ? x - w : x - w / 2; return [x0, y - 8, x0 + w, y + 2]; };
    const overlap = (p: Box, q: Box) => Math.max(0, Math.min(p[2], q[2]) - Math.max(p[0], q[0])) * Math.max(0, Math.min(p[3], q[3]) - Math.max(p[1], q[1]));
    for (const l of this.items) {
      let best: [number, number, Anchor] = l.cands[0], bestHit = Infinity;
      for (const c of l.cands) {
        const b = boxOf(c[0], c[1], c[2], l.w);
        let hit = 0;
        for (const o of this.boxes) hit += overlap(b, o);
        for (const o of placed) hit += 3 * overlap(b, o);
        if (hit < bestHit) { best = c; bestHit = hit; }
        if (hit === 0) break;
      }
      placed.push(boxOf(best[0], best[1], best[2], l.w));
      out.push(`<text class="${l.cls}" x="${best[0]}" y="${best[1]}" text-anchor="${best[2]}" fill="#123">${l.html}</text>`);
    }
    return out.join('');
  }
}

function part(it: SpecItem, leads: Hole[], pl: { dir: 'v' | 'h'; flip: boolean }, cx: C, cy: C, L: Labels): string {
  const ref = esc(it.ref);
  if (it.shape === 'dip8') { const c = chip(it, pl as never, cx, cy, true); L.obstacle(chipBox(pl as never, cx, cy)); return c; }
  if (it.shape === 'to92') {
    // Three leads down a column; the flat face is on the left when the leads read top to bottom as the
    // pinout (flat face toward you, left to right), on the right when turned round.
    const x = cx(leads[0][0]), ys = leads.map(h => cy(h[1])), top = Math.min(...ys) - 9, bot = Math.max(...ys) + 9;
    const flatLeft = leads[0][1] < leads[2][1], fx = flatLeft ? x - 6 : x + 6, bulge = flatLeft ? 1 : 0;
    const out = [`<path d="M ${fx} ${top} A ${(bot - top) / 2} ${(bot - top) / 2} 0 0 ${bulge} ${fx} ${bot} Z" fill="#9aa0a6" fill-opacity="0.85" stroke="#555"/>`];
    leads.forEach((h, k) => out.push(`<circle cx="${cx(h[0])}" cy="${cy(h[1])}" r="2.4" fill="#333"/><text class="vl" x="${flatLeft ? x - 10 : x + 10}" y="${cy(h[1]) + 3}" text-anchor="${flatLeft ? 'end' : 'start'}">${esc(it.pins[k].label ?? '')}</text>`));
    L.obstacle([x - 15, top, x + 15, bot]);
    L.add(ref, it.ref.length, 'vr', [[x, top - 3, 'middle'], [x, bot + 9, 'middle'], [flatLeft ? x + 14 : x - 14, (top + bot) / 2 + 3, flatLeft ? 'start' : 'end']]);
    return out.join('');
  }
  const [a, b] = leads, ax = cx(a[0]), ay = cy(a[1]), bx = cx(b[0]), by = cy(b[1]);
  const vertical = a[0] === b[0], len = Math.hypot(bx - ax, by - ay), mx = (ax + bx) / 2, my = (ay + by) / 2;
  const out = [`<line x1="${ax}" y1="${ay}" x2="${bx}" y2="${by}" stroke="#9a9a9a" stroke-width="1.6"/>`];
  for (const [hx, hy] of [[ax, ay], [bx, by]]) out.push(`<circle cx="${hx}" cy="${hy}" r="2.4" fill="#333"/>`);
  if (it.shape === 'standing' && (it.kind === 'R' || it.kind === 'D')) {
    // Upright resistor or diode: the body stands on the first lead, the other lead loops over to its hole.
    // A diode's body stands on the anode; the bar on the loop marks the cathode.
    const diode = it.kind === 'D', ux = (bx - ax) / (len || 1), uy = (by - ay) / (len || 1);
    out.push(`<line x1="${ax}" y1="${ay}" x2="${bx}" y2="${by}" stroke="#777" stroke-width="2.2"/>`);
    if (diode) out.push(`<line x1="${bx - ux * 6 - uy * 5}" y1="${by - uy * 6 + ux * 5}" x2="${bx - ux * 6 + uy * 5}" y2="${by - uy * 6 - ux * 5}" stroke="#222" stroke-width="2.5"/>`);
    out.push(`<circle cx="${ax}" cy="${ay}" r="7.5" fill="${diode ? '#222' : '#8ec3ea'}" stroke="#334" stroke-width="0.8"/>`);
    L.obstacle([ax - 7.5, ay - 7.5, ax + 7.5, ay + 7.5]);
    const html = `<tspan class="vr">${ref}</tspan> ${esc(it.value)}`, n = it.ref.length + it.value.length + 1;
    L.add(html, n, 'vv', [[ax + 10, ay + 3, 'start'], [ax - 10, ay + 3, 'end'], [ax, ay - 10, 'middle'], [ax, ay + 18, 'middle']]);
    return out.join('');
  }
  if (it.shape === 'standing') {
    const r = Math.max(8, Math.min(13, len / 2 + 4)), led = it.kind === 'LED';
    out.push(`<circle cx="${mx}" cy="${my}" r="${r}" fill="${led ? '#e54848' : '#3d6fae'}" fill-opacity="0.9" stroke="#223"/>`);
    if (it.polarized) {
      const plus = it.pins[0].label === '+' ? [ax, ay] : null, minus = led ? [bx, by] : null;
      if (plus) out.push(`<text class="vl" x="${plus[0] + (vertical ? 9 : 0)}" y="${plus[1] + (vertical ? 3 : -7)}" text-anchor="middle" fill="#fff">+</text>`);
      if (minus) out.push(`<text class="vl" x="${minus[0] + (vertical ? 9 : 0)}" y="${minus[1] + (vertical ? 3 : -7)}" text-anchor="middle">−</text>`);
    }
    out.push(`<text class="vv" x="${mx}" y="${my + 3}" text-anchor="middle" fill="#fff">${esc(it.value)}</text>`);
    L.obstacle([mx - r, my - r, mx + r, my + r]);
    L.add(ref, it.ref.length, 'vr', [[mx + r + 2, my - r + 4, 'start'], [mx - r - 2, my - r + 4, 'end'], [mx, my - r - 3, 'middle'], [mx, my + r + 9, 'middle'], [mx + r + 2, my + r, 'start'], [mx - r - 2, my + r, 'end']]);
    return out.join('');
  }
  // Lying part: a body between the leads, labelled along it.
  const bl = Math.max(12, Math.min(len - 8, 3.4 * P)), bw = 9;
  const diode = it.kind === 'D', cap = it.kind === 'C';
  const fill = diode ? '#222' : cap ? '#c23b2e' : it.kind === 'L' ? '#4a9a5a' : '#8ec3ea';
  const ang = Math.atan2(by - ay, bx - ax) * 180 / Math.PI;
  out.push(`<g transform="translate(${mx} ${my}) rotate(${ang})">`);
  out.push(`<rect x="${-bl / 2}" y="${-bw / 2}" width="${bl}" height="${bw}" rx="${cap ? 4 : 3}" fill="${fill}" stroke="#333" stroke-width="0.8"/>`);
  if (diode) out.push(`<rect x="${bl / 2 - 4}" y="${-bw / 2}" width="2.6" height="${bw}" fill="#ccc"/>`); // band: cathode
  // Reference and value on the body when they fit (else the value alone, the reference beside it).
  const flipText = ang > 90 || ang <= -90, both = `${it.ref} ${it.value}`, fits = both.length * 5.2 <= bl - 4;
  out.push(`<text class="vv" x="0" y="3" text-anchor="middle" fill="${diode || cap ? '#fff' : '#123'}"${flipText ? ' transform="rotate(180)"' : ''}>${esc(fits ? both : it.value)}</text>`);
  out.push('</g>');
  L.obstacle(vertical ? [mx - bw / 2, my - bl / 2, mx + bw / 2, my + bl / 2] : [mx - bl / 2, my - bw / 2, mx + bl / 2, my + bw / 2]);
  if (!fits) {
    L.add(ref, it.ref.length, 'vr', vertical
      ? [[mx + 7, my + 3, 'start'], [mx - 7, my + 3, 'end'], [mx + 7, my - bl / 2 + 6, 'start'], [mx - 7, my + bl / 2, 'end'], [mx, my - bl / 2 - 3, 'middle']]
      : [[mx, my - 7, 'middle'], [mx, my + 13, 'middle'], [mx - bl / 2 - 3, my + 3, 'end'], [mx + bl / 2 + 3, my + 3, 'start']]);
  }
  return out.join('');
}

const chipBox = (pl: { x: number; y: number }, cx: C, cy: C): Box => [cx(pl.x) - 6, cy(pl.y) - 9, cx(pl.x + 3) + 6, cy(pl.y + 3) + 9];

function chip(it: SpecItem, pl: { x: number; y: number; flip: boolean }, cx: C, cy: C, labels: boolean): string {
  const { x, y } = pl, x0 = cx(x) - 6, x1 = cx(x + 3) + 6, y0 = cy(y) - 9, y1 = cy(y + 3) + 9;
  const out = [`<rect x="${x0}" y="${y0}" width="${x1 - x0}" height="${y1 - y0}" rx="2" fill="#555" fill-opacity="${labels ? 0.8 : 0.25}" stroke="#222"/>`];
  const ny = pl.flip ? y1 : y0, mid = (x0 + x1) / 2;
  out.push(`<path d="M ${mid - 5} ${ny} A 5 5 0 0 ${pl.flip ? 1 : 0} ${mid + 5} ${ny}" fill="#fff" stroke="#222"/>`);
  if (!labels) return out.join('');
  footprint(it, { x, y, dir: 'v', span: 0, flip: pl.flip }).leads.forEach((h, k) => {
    const left = h[0] === x;
    out.push(`<circle cx="${cx(h[0])}" cy="${cy(h[1])}" r="3" fill="#ddd" stroke="#222"/><text class="vl" x="${cx(h[0]) + (left ? 7 : -7)}" y="${cy(h[1]) + 3}" text-anchor="${left ? 'start' : 'end'}" fill="#fff">${k + 1}</text>`);
  });
  out.push(`<text class="vr" x="${mid}" y="${(y0 + y1) / 2 - 2}" text-anchor="middle" fill="#fff">${esc(it.ref)}</text>`);
  out.push(`<text class="vv" x="${mid}" y="${(y0 + y1) / 2 + 9}" text-anchor="middle" fill="#fff">${esc(it.value)}</text>`);
  return out.join('');
}

/** The cuts and links as a list (holes named row letter + column number, from the component side). */
export function cutList(b: Board): { cuts: string[]; links: string[] } {
  const byPos = (p: Hole, q: Hole) => p[1] - q[1] || p[0] - q[0];
  return {
    cuts: b.cuts.slice().sort(byPos).map(holeName),
    links: b.links.map(l => `${holeName(l.a)}–${holeName(l.b)}`),
  };
}
