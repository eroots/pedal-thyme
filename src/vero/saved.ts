// Veroboard layouts kept with a schematic (in its project file and the browser session). What's kept is
// the board itself: where each part goes, the pad holes, links and cuts. On loading, and whenever the
// schematic changes, each layout is put back together against the schematic as it is now and checked from
// scratch, so one that no longer matches can't pass as verified. Parts are found by id and pads by the
// net on their copper, so moving parts around the drawing, renaming a knob or changing a value leaves a
// layout valid (net names can change with any edit, so they aren't kept).
import { checkBoard, conductors, footprint, type Board, type Hole, type Link, type Placement } from './board';
import type { GenerateResult } from './generate';
import { standUpright, type BoardSpec } from './spec';

export interface SavedLayout {
  /** Generated with resistors and diodes standing upright. */
  upright: boolean;
  cols: number;
  rows: number;
  /** Parts (not pads): id, x, y, dir, span, flip. */
  parts: [id: string, x: number, y: number, dir: 'v' | 'h', span: number, flip: boolean][];
  pads: Hole[];
  links: [Hole, Hole][];
  cuts: Hole[];
}

/**
 * Layouts with resistors and diodes lying flat and standing upright are two sets, each with its own
 * choice; the panel shows one set at a time.
 */
export interface SavedLayouts {
  /** The layout chosen in each set (indexes into `layouts`, at most one per set). */
  picks: number[];
  /** The next seed to try, so searching again after a reload finds new layouts. */
  seed: number;
  layouts: SavedLayout[];
}

/** A layout put back together: a checked result, its spec, and what was saved. */
export type Restored = GenerateResult & { spec: BoardSpec; saved: SavedLayout };

export function packLayout(spec: BoardSpec, b: Board, upright: boolean): SavedLayout {
  const parts: SavedLayout['parts'] = [], pads: Hole[] = [];
  spec.items.forEach((it, i) => {
    const p = b.places[i];
    if (it.shape === 'pad') pads.push([p.x, p.y]);
    else parts.push([it.id, p.x, p.y, p.dir, p.span, p.flip]);
  });
  return { upright, cols: b.cols, rows: b.rows, parts, pads, links: b.links.map(l => [l.a, l.b]), cuts: b.cuts };
}

/** A saved layout against the schematic's spec (flat parts): the checked result, or why it doesn't fit. */
export function restoreLayout(plain: BoardSpec, s: SavedLayout): Restored | { problem: string } {
  const spec = s.upright ? standUpright(plain) : plain;
  const byId = new Map(s.parts.map(p => [p[0], p]));
  const ids = new Set(spec.items.map(it => it.id));
  if (s.parts.some(p => !ids.has(p[0]))) return { problem: 'a part on the board has been removed.' };
  const places: (Placement | null)[] = [];
  for (const it of spec.items) {
    if (it.shape === 'pad') { places.push(null); continue; }
    const p = byId.get(it.id);
    if (!p) return { problem: `${it.ref} isn't on the board.` };
    places.push({ x: p[1], y: p[2], dir: p[3], span: p[4], flip: p[5] });
  }
  // What the copper joins, and the nets of the parts' leads on each piece.
  const root = conductors({ cols: s.cols, rows: s.rows, links: s.links.map(([a, b]) => ({ net: '', a, b })), cuts: s.cuts });
  const on = new Map<string, { net: string; item: number }[]>();
  const add = (i: number) => footprint(spec.items[i], places[i]!).leads.forEach((h, k) => { const r = root(h); on.set(r, [...(on.get(r) ?? []), { net: spec.items[i].pins[k].net, item: i }]); });
  spec.items.forEach((_, i) => { if (places[i]) add(i); });
  // A two-lead part whose leads' copper says it's the other way round (e.g. a cap whose pin order once
  // came from its DC voltages) is turned round.
  const others = (h: Hole, i: number) => (on.get(root(h)) ?? []).filter(e => e.item !== i).map(e => e.net);
  spec.items.forEach((it, i) => {
    const p = places[i];
    if (!p || it.pins.length !== 2 || it.pins[0].net === it.pins[1].net) return;
    const [a, b] = footprint(it, p).leads, [na, nb] = it.pins.map(q => q.net);
    const fits = (x: Hole, n: string) => others(x, i).includes(n);
    if (!fits(a, na) && !fits(b, nb) && fits(a, nb) && fits(b, na)) {
      places[i] = { ...p, flip: !p.flip };
      for (const [r, es] of on) on.set(r, es.filter(e => e.item !== i));
      add(i);
    }
  });
  const netsOn = new Map([...on].map(([r, es]) => [r, es.map(e => e.net)]));
  // Each pad goes on the saved pad hole whose copper carries its net.
  const free = s.pads.slice();
  spec.items.forEach((it, i) => {
    if (it.shape !== 'pad') return;
    const at = free.findIndex(h => netsOn.get(root(h))?.includes(it.pins[0].net));
    if (at >= 0) { const [h] = free.splice(at, 1); places[i] = { x: h[0], y: h[1], dir: 'v', span: 0, flip: false }; }
  });
  const missing = spec.items.find((_, i) => !places[i]);
  if (missing) return { problem: `${missing.ref} has no pad on the board.` };
  const links: Link[] = s.links.map(([a, b], i) => ({ net: netsOn.get(root(a))?.[0] ?? netsOn.get(root(b))?.[0] ?? `link:${i}`, a, b }));
  const board: Board = { cols: s.cols, rows: s.rows, places: places as Placement[], links, cuts: s.cuts };
  const check = checkBoard(spec, board);
  if (!check.ok) return { problem: check.problems[0] };
  return { spec, saved: s, board, check, cost: 0, hard: 0, unlinked: 0 };
}

const MAX_SIZE = 200, MAX_LAYOUTS = 8, MAX_ITEMS = 5000;
const count = (v: unknown, max: number): v is number => Number.isInteger(v) && (v as number) >= 0 && (v as number) <= max;

/**
 * Saved layouts from outside the app (an opened file, the saved session), rebuilt with checked types; null
 * if they aren't sound. Links must be straight: walking along a crooked one would never reach its end.
 */
export function sanitizeLayouts(d: unknown): SavedLayouts | null {
  if (!d || typeof d !== 'object') return null;
  const q = d as Record<string, unknown>;
  if (!Array.isArray(q.layouts) || !q.layouts.length || q.layouts.length > MAX_LAYOUTS) return null;
  const layouts: SavedLayout[] = [];
  for (const raw of q.layouts as unknown[]) {
    const l = raw as Partial<Record<keyof SavedLayout, unknown>> | null;
    if (!l || typeof l !== 'object' || !count(l.cols, MAX_SIZE) || !count(l.rows, MAX_SIZE)) return null;
    const { cols, rows } = l as { cols: number; rows: number };
    const hole = (h: unknown): h is Hole => Array.isArray(h) && h.length === 2 && count(h[0], cols - 1) && count(h[1], rows - 1);
    const list = (v: unknown): v is unknown[] => Array.isArray(v) && v.length <= MAX_ITEMS;
    if (!list(l.parts) || !list(l.pads) || !list(l.links) || !list(l.cuts)) return null;
    if (!l.pads.every(hole) || !l.cuts.every(hole)) return null;
    const straight = (k: unknown): k is [Hole, Hole] => Array.isArray(k) && k.length === 2 && hole(k[0]) && hole(k[1]) && (k[0][0] === k[1][0]) !== (k[0][1] === k[1][1]);
    if (!l.links.every(straight)) return null;
    const parts: SavedLayout['parts'] = [];
    for (const p of l.parts) {
      if (!Array.isArray(p) || p.length !== 6) return null;
      const [id, x, y, dir, span, flip] = p as unknown[];
      if (typeof id !== 'string' || id.length > 300 || !count(x, cols - 1) || !count(y, rows - 1) || (dir !== 'v' && dir !== 'h') || !count(span, MAX_SIZE) || typeof flip !== 'boolean') return null;
      parts.push([id, x, y, dir, span, flip]);
    }
    const copy = (h: Hole): Hole => [h[0], h[1]];
    layouts.push({
      upright: l.upright === true, cols, rows, parts,
      pads: (l.pads as Hole[]).map(copy), links: (l.links as [Hole, Hole][]).map(([a, b]) => [copy(a), copy(b)]), cuts: (l.cuts as Hole[]).map(copy),
    });
  }
  // One choice per set (files from before the two sets have a single `pick`).
  const asked = Array.isArray(q.picks) ? (q.picks as unknown[]).slice(0, MAX_LAYOUTS) : [q.pick];
  const picks: number[] = [];
  for (const i of asked) if (count(i, layouts.length - 1) && !picks.some(j => layouts[j].upright === layouts[i].upright)) picks.push(i);
  return { picks, seed: count(q.seed, 1e9) ? Math.max(1, q.seed) : 1, layouts };
}

/** The layouts in one set (flat or upright), and the one chosen there. */
export function layoutSet(s: SavedLayouts | null, upright: boolean): { layouts: SavedLayout[]; pick?: SavedLayout } {
  const layouts = s ? s.layouts.filter(l => l.upright === upright) : [];
  return { layouts, pick: s?.picks.map(i => s.layouts[i]).find(l => l?.upright === upright) };
}

/** `s` with one set replaced (the other kept as it is). */
export function withLayoutSet(s: SavedLayouts | null, upright: boolean, layouts: SavedLayout[], pick: SavedLayout | undefined, seed: number): SavedLayouts {
  const other = layoutSet(s, !upright), all = [...other.layouts, ...layouts];
  return { picks: [other.pick, pick].filter((l): l is SavedLayout => !!l).map(l => all.indexOf(l)), seed, layouts: all };
}
