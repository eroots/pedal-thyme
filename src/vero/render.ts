// Veroboard drawing (seen from the component side, strips left to right): copper strips, cuts, links,
// parts labelled with their values (black on white), pin labels where they matter, and the off-board pads
// labelled at the strip ends. Holes are on a 0.1" (2.54 mm) pitch, so the SVG prints at true size.
import { footprint, linkBody, type Board, type Hole } from './board';
import type { BoardSpec, SpecItem } from './spec';

const P = 20; // drawing units per hole (0.1")
const MM_PER_UNIT = 2.54 / P;

export interface VeroDrawOptions {
  /** Draw the parts (false: the strips, cuts and links only, for cutting the board). */
  parts?: boolean;
}

export interface VeroDrawing { svg: string; width: number; height: number; widthMm: number; heightMm: number }

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
/** Row letters A–Z, then AA, AB …; columns are numbered from 1. */
export const rowName = (r: number): string => (r < 26 ? String.fromCharCode(65 + r) : rowName(Math.floor(r / 26) - 1) + String.fromCharCode(65 + (r % 26)));
export const holeName = (h: Hole): string => `${rowName(h[1])}${h[0] + 1}`;

const PAD_COLORS: [RegExp, string][] = [[/^Input/, '#2e9e44'], [/^Output/, '#2e9e44'], [/^Ground/, '#222'], [/V\b|^9V|^V\d/, '#d33']];
const padColor = (label: string) => PAD_COLORS.find(([re]) => re.test(label))?.[1] ?? '#3466c2';
const STYLE = '<style>.vg{font:9px sans-serif;fill:#8a7a55}.vp{font:600 11px sans-serif;fill:#222}.vv{font:600 10px sans-serif;fill:#000}.vl{font:700 8px sans-serif;fill:#111}.vh{font:700 13px sans-serif;fill:#333}</style>';

/** One view of the board: with the parts, or the strips, cuts and links only. */
export function veroSvg(spec: BoardSpec, b: Board, opt: VeroDrawOptions = {}): VeroDrawing & { body: string } {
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
  // Chips before the links, so links running under them show.
  const labels = showParts ? new Labels() : null;
  spec.items.forEach((it, i) => { if (it.shape === 'dip8') o.push(chip(it, b.places[i], cx, cy, labels)); });
  // Links.
  for (const l of b.links) {
    o.push(`<line x1="${cx(l.a[0])}" y1="${cy(l.a[1])}" x2="${cx(l.b[0])}" y2="${cy(l.b[1])}" stroke="#8d949b" stroke-width="3.6" stroke-linecap="round"/>`);
    for (const h of [l.a, l.b]) o.push(`<circle cx="${cx(h[0])}" cy="${cy(h[1])}" r="2.8" fill="#555"/>`);
  }
  if (labels) {
    for (const [c, r] of b.cuts) labels.obstacle([cx(c) - 7, cy(r) - 7, cx(c) + 7, cy(r) + 7]);
    for (const l of b.links) for (const h of [l.a, l.b]) labels.hole(cx(h[0]), cy(h[1]));
    spec.items.forEach((it, i) => { for (const h of footprint(it, b.places[i]).leads) labels.hole(cx(h[0]), cy(h[1])); });
    // A chip's value goes on it, unless a link runs underneath: then beside it.
    const linked = new Set(b.links.flatMap(l => [l.a, l.b, ...linkBody(l)]).map(h => `${h[0]},${h[1]}`));
    spec.items.forEach((it, i) => {
      if (it.shape !== 'dip8') return;
      const box = labels.obstacle(chipBox(b.places[i], cx, cy)), mid = (box[0] + box[2]) / 2;
      if (footprint(it, b.places[i]).under!.some(h => linked.has(`${h[0]},${h[1]}`))) labels.add(it.value, [[mid, box[1] - 4, 'middle'], [mid, box[3] + 12, 'middle']]);
      else labels.fixed(it.value, [mid, (box[1] + box[3]) / 2 + 4, 'middle']);
    });
    spec.items.forEach((it, i) => { if (it.shape !== 'pad' && it.shape !== 'dip8') o.push(part(it, footprint(it, b.places[i]).leads, b.places[i], cx, cy, labels)); });
    o.push(labels.render());
  }

  const body = STYLE + o.join('');
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H}" width="${W}" height="${H}"><rect width="${W}" height="${H}" fill="#fff"/>${body}</svg>`;
  return { svg, body, width: W, height: H, widthMm: W * MM_PER_UNIT, heightMm: H * MM_PER_UNIT };
}

/**
 * The board with its parts and, when `cuts` is set, the strips, cuts and links alone beside it (for
 * cutting and linking before the parts go in), titled, in one drawing at the same scale.
 */
export function veroSheet(spec: BoardSpec, b: Board, opt: { cuts: boolean }): VeroDrawing {
  const views = [veroSvg(spec, b, { parts: true }), ...(opt.cuts ? [veroSvg(spec, b, { parts: false })] : [])];
  const titles = ['Parts', 'Cuts and links'], TH = 22, GAP = 24;
  const W = views.reduce((s, v) => s + v.width, 0) + GAP * (views.length - 1), H = TH + Math.max(...views.map(v => v.height));
  let x = 0;
  const o = views.map((v, k) => {
    const g = `<text class="vh" x="${x + 14}" y="16">${titles[k]}</text><svg x="${x}" y="${TH}" width="${v.width}" height="${v.height}" viewBox="0 0 ${v.width} ${v.height}">${v.body}</svg>`;
    x += v.width + GAP;
    return g;
  });
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H}" width="${W}" height="${H}"><rect width="${W}" height="${H}" fill="#fff"/>${STYLE}${o.join('')}</svg>`;
  return { svg, width: W, height: H, widthMm: W * MM_PER_UNIT, heightMm: H * MM_PER_UNIT };
}

type C = (n: number) => number;
type Box = [number, number, number, number];
type Anchor = 'start' | 'middle' | 'end';
/** A spot for a label: where its text sits, and whether it reads up the board (along a vertical part). */
type Spot = [x: number, y: number, anchor: Anchor, up?: boolean];

/**
 * Value labels, black on white, placed last: each tries its candidate spots in turn and takes the first
 * that is clear of part bodies (other than its own part's), leads, cuts and the labels already placed, or
 * the least crowded one.
 */
class Labels {
  private items: { text: string; w: number; spots: Spot[]; own?: Box }[] = [];
  private boxes: Box[] = [];
  obstacle(b: Box): Box { this.boxes.push(b); return b; }
  hole(x: number, y: number, r = 3.5): void { this.boxes.push([x - r, y - r, x + r, y + r]); }
  add(text: string, spots: Spot[], own?: Box): void { this.items.push({ text, w: text.length * 6.1 + 5, spots, own }); }
  /** A label that goes where it's told (over a chip, whatever is under it). */
  fixed(text: string, spot: Spot): void { this.items.unshift({ text, w: text.length * 6.1 + 5, spots: [spot], own: undefined }); }
  render(): string {
    const out: string[] = [], placed: Box[] = [];
    const boxOf = ([x, y, a, up]: Spot, w: number): Box => {
      const s = a === 'start' ? 0 : a === 'end' ? -w : -w / 2;
      return up ? [x - 9, y - s - w, x + 3, y - s] : [x + s, y - 9, x + s + w, y + 3];
    };
    const overlap = (p: Box, q: Box) => Math.max(0, Math.min(p[2], q[2]) - Math.max(p[0], q[0])) * Math.max(0, Math.min(p[3], q[3]) - Math.max(p[1], q[1]));
    for (const l of this.items) {
      let best = l.spots[0], bestHit = Infinity;
      for (const c of l.spots) {
        const b = boxOf(c, l.w);
        let hit = 0;
        for (const o of this.boxes) if (o !== l.own) hit += overlap(b, o);
        for (const o of placed) hit += 3 * overlap(b, o);
        if (hit < bestHit) { best = c; bestHit = hit; }
        if (hit === 0) break;
      }
      const b = boxOf(best, l.w);
      placed.push(b);
      const [x, y, a, up] = best;
      out.push(`<rect x="${b[0]}" y="${b[1]}" width="${b[2] - b[0]}" height="${b[3] - b[1]}" rx="2" fill="#fff" stroke="#555" stroke-width="0.6"/>`);
      out.push(`<text class="vv" x="${x}" y="${y}" text-anchor="${a}"${up ? ` transform="rotate(-90 ${x} ${y})"` : ''}>${esc(l.text)}</text>`);
    }
    return out.join('');
  }
}

function part(it: SpecItem, leads: Hole[], pl: { dir: 'v' | 'h'; flip: boolean }, cx: C, cy: C, L: Labels): string {
  const value = it.value;
  if (it.shape === 'to92') {
    // Three leads down a column; the flat face is on the left when the leads read top to bottom as the
    // pinout (flat face toward you, left to right), on the right when turned round.
    const x = cx(leads[0][0]), ys = leads.map(h => cy(h[1])), top = Math.min(...ys) - 10, bot = Math.max(...ys) + 10;
    const flatLeft = leads[0][1] < leads[2][1], fx = flatLeft ? x - 7 : x + 7, bulge = flatLeft ? 1 : 0;
    const out = [`<path d="M ${fx} ${top} A ${(bot - top) / 2} ${(bot - top) / 2} 0 0 ${bulge} ${fx} ${bot} Z" fill="#9aa0a6" stroke="#333" stroke-width="1.4"/>`];
    leads.forEach((h, k) => out.push(`<circle cx="${cx(h[0])}" cy="${cy(h[1])}" r="3" fill="#333"/><text class="vl" x="${flatLeft ? x - 11 : x + 11}" y="${cy(h[1]) + 3}" text-anchor="${flatLeft ? 'end' : 'start'}">${esc(it.pins[k].label ?? '')}</text>`));
    L.obstacle([x - 17, top, x + 17, bot]);
    L.add(value, [[x, top - 4, 'middle'], [x, bot + 12, 'middle'], [flatLeft ? x + 16 : x - 16, (top + bot) / 2 + 4, flatLeft ? 'start' : 'end']]);
    return out.join('');
  }
  const [a, b] = leads, ax = cx(a[0]), ay = cy(a[1]), bx = cx(b[0]), by = cy(b[1]);
  const vertical = a[0] === b[0], len = Math.hypot(bx - ax, by - ay), mx = (ax + bx) / 2, my = (ay + by) / 2;
  const out = [`<line x1="${ax}" y1="${ay}" x2="${bx}" y2="${by}" stroke="#8a8a8a" stroke-width="2.6"/>`];
  for (const [hx, hy] of [[ax, ay], [bx, by]]) out.push(`<circle cx="${hx}" cy="${hy}" r="3" fill="#333"/>`);
  // Label spots beside a point (a standing part's body).
  const beside = (x: number, y: number, r: number): Spot[] => [[x + r + 3, y + 4, 'start'], [x - r - 3, y + 4, 'end'], [x, y - r - 4, 'middle'], [x, y + r + 12, 'middle']];
  if (it.shape === 'standing' && (it.kind === 'R' || it.kind === 'D')) {
    // Upright resistor or diode: the body stands on the first lead, the other lead loops over to its hole.
    // A diode's body stands on the anode; the bar on the loop marks the cathode.
    const diode = it.kind === 'D', ux = (bx - ax) / (len || 1), uy = (by - ay) / (len || 1);
    if (diode) out.push(`<line x1="${bx - ux * 7 - uy * 6}" y1="${by - uy * 7 + ux * 6}" x2="${bx - ux * 7 + uy * 6}" y2="${by - uy * 7 - ux * 6}" stroke="#111" stroke-width="3"/>`);
    out.push(`<circle cx="${ax}" cy="${ay}" r="8.5" fill="${diode ? '#222' : '#8ec3ea'}" stroke="#223" stroke-width="1.4"/>`);
    L.obstacle([ax - 8.5, ay - 8.5, ax + 8.5, ay + 8.5]);
    L.add(value, beside(ax, ay, 8.5));
    return out.join('');
  }
  if (it.shape === 'standing') {
    // Electrolytic (blue, a pale stripe on the − side), big non-polarised cap (a red box, like the film
    // caps) or LED (red), standing between its leads.
    const r = Math.max(9, Math.min(14, len / 2 + 5)), led = it.kind === 'LED';
    if (it.kind === 'C' && !it.polarized) out.push(`<rect x="${mx - r}" y="${my - r}" width="${2 * r}" height="${2 * r}" rx="3" fill="#c23b2e" stroke="#222" stroke-width="1.4"/>`);
    else out.push(`<circle cx="${mx}" cy="${my}" r="${r}" fill="${led ? '#e54848' : '#3d6fae'}" stroke="#223" stroke-width="1.4"/>`);
    if (it.polarized && !led && it.pins[0].label === '+') {
      // The stripe: the half circle's edge on the − lead's side.
      const ux = (bx - ax) / (len || 1), uy = (by - ay) / (len || 1), ang = Math.atan2(uy, ux) * 180 / Math.PI;
      out.push(`<path d="M ${r * 0.55} ${-r * 0.83} A ${r} ${r} 0 0 1 ${r * 0.55} ${r * 0.83} Z" fill="#c9d6e6" transform="translate(${mx} ${my}) rotate(${ang})"/>`);
      out.push(`<text class="vl" x="${ax + (vertical ? 10 : 0)}" y="${ay + (vertical ? 3 : -8)}" text-anchor="middle">+</text>`);
    }
    if (led) out.push(`<text class="vl" x="${bx + (vertical ? 10 : 0)}" y="${by + (vertical ? 3 : -8)}" text-anchor="middle">−</text>`);
    const own = L.obstacle([mx - r, my - r, mx + r, my + r]);
    L.add(value, [[mx, my + 4, 'middle'], ...beside(mx, my, r)], own);
    return out.join('');
  }
  // Lying part: a body between the leads, its value on it.
  const ang = Math.atan2(by - ay, bx - ax) * 180 / Math.PI, diode = it.kind === 'D', cap = it.kind === 'C';
  out.push(`<g transform="translate(${mx} ${my}) rotate(${ang})">`);
  let bl: number, bw: number;
  if (cap && it.ceramic) {
    // Ceramic disc (under 1 nF): a small orange disc.
    bl = Math.max(14, Math.min(len - 6, 26)); bw = 13;
    out.push(`<ellipse rx="${bl / 2}" ry="${bw / 2}" fill="#e9a227" stroke="#5a3a00" stroke-width="1.4"/>`);
  } else {
    bl = Math.max(14, Math.min(len - 8, 3.4 * P)); bw = cap ? 13 : 11;
    const fill = diode ? '#222' : cap ? '#c23b2e' : it.kind === 'L' ? '#4a9a5a' : '#8ec3ea';
    out.push(`<rect x="${-bl / 2}" y="${-bw / 2}" width="${bl}" height="${bw}" rx="${cap ? 2 : 4}" fill="${fill}" stroke="#222" stroke-width="1.4"/>`);
    if (diode) out.push(`<rect x="${bl / 2 - 5}" y="${-bw / 2}" width="3" height="${bw}" fill="#ccc"/>`); // band: cathode
  }
  out.push('</g>');
  const own = L.obstacle(vertical ? [mx - bw / 2, my - bl / 2, mx + bw / 2, my + bl / 2] : [mx - bl / 2, my - bw / 2, mx + bl / 2, my + bw / 2]);
  L.add(value, vertical
    ? [[mx + 4, my, 'middle', true], [mx + bw / 2 + 3, my + 4, 'start'], [mx - bw / 2 - 3, my + 4, 'end']]
    : [[mx, my + 4, 'middle'], [mx, my - bw / 2 - 4, 'middle'], [mx, my + bw / 2 + 12, 'middle']], own);
  return out.join('');
}

const chipBox = (pl: { x: number; y: number }, cx: C, cy: C): Box => [cx(pl.x) - 7, cy(pl.y) - 10, cx(pl.x + 3) + 7, cy(pl.y + 3) + 10];

/** A DIP-8: the body with its notch, and (with labels) its pin numbers; the value is a label. Links may run
 *  under it, so it's drawn before them, see-through. */
function chip(it: SpecItem, pl: { x: number; y: number; flip: boolean }, cx: C, cy: C, labels: Labels | null): string {
  const { x, y } = pl, [x0, y0, x1, y1] = chipBox(pl, cx, cy);
  const out = [`<rect x="${x0}" y="${y0}" width="${x1 - x0}" height="${y1 - y0}" rx="2" fill="#444" fill-opacity="${labels ? 0.75 : 0.25}" stroke="#111" stroke-width="1.4"/>`];
  const ny = pl.flip ? y1 : y0, mid = (x0 + x1) / 2;
  out.push(`<path d="M ${mid - 5} ${ny} A 5 5 0 0 ${pl.flip ? 1 : 0} ${mid + 5} ${ny}" fill="#fff" stroke="#111"/>`);
  if (!labels) return out.join('');
  footprint(it, { x, y, dir: 'v', span: 0, flip: pl.flip }).leads.forEach((h, k) => {
    const left = h[0] === x;
    out.push(`<circle cx="${cx(h[0])}" cy="${cy(h[1])}" r="3.4" fill="#ddd" stroke="#111"/><text class="vl" x="${cx(h[0]) + (left ? 8 : -8)}" y="${cy(h[1]) + 3}" text-anchor="${left ? 'start' : 'end'}" style="fill:#fff">${k + 1}</text>`);
  });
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
