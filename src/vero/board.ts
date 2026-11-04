// A veroboard: copper strips run left to right (one per row), parts sit on top with their leads in holes,
// cuts break strips at holes, and wire links join strips (they may run under a chip). `checkBoard` works
// out what the copper connects and compares it with the spec: every net's leads on one piece of copper,
// and no two nets touching.
import type { BoardSpec, SpecItem } from './spec';

export type Hole = [col: number, row: number];

/** Where a part sits. Two-lead parts: `dir` 'v' (down a column) or 'h' (along a strip, over a cut). */
export interface Placement {
  x: number;
  y: number;
  dir: 'v' | 'h';
  /** Holes from the first lead to the last (two-lead parts), ≥ 2 lying, ≥ 1 standing. */
  span: number;
  /** Reversed: the footprint's leads in the opposite order (or, for a chip, turned round). */
  flip: boolean;
}

export interface Link { net: string; a: Hole; b: Hole }

export interface Board {
  cols: number;
  rows: number;
  /** One per spec item, in the same order. */
  places: Placement[];
  links: Link[];
  /** Holes where the strip is cut. */
  cuts: Hole[];
}

/**
 * The holes a part's leads go in (footprint order), the holes its body covers, and (chips) the holes under
 * it, where links may go but no other part.
 */
export function footprint(it: SpecItem, p: Placement): { leads: Hole[]; body: Hole[]; under?: Hole[] } {
  const { x, y } = p;
  switch (it.shape) {
    case 'pad': return { leads: [[x, y]], body: [] };
    case 'to92': {
      const leads: Hole[] = [[x, y], [x, y + 1], [x, y + 2]];
      return { leads: p.flip ? leads.reverse() : leads, body: [] };
    }
    case 'dip8': {
      // Pins 1–4 down the left column, 8–5 up the right, three columns apart; turned round, pin 1 is
      // bottom right.
      const leads: Hole[] = [];
      for (let i = 0; i < 8; i++) {
        const left = i < 4, k = left ? i : 7 - i;
        leads.push(p.flip ? [left ? x + 3 : x, y + 3 - k] : [left ? x : x + 3, y + k]);
      }
      const under: Hole[] = [];
      for (let k = 0; k < 4; k++) under.push([x + 1, y + k], [x + 2, y + k]);
      return { leads, body: [], under };
    }
    default: {
      const s = p.span, end: Hole = p.dir === 'v' ? [x, y + s] : [x + s, y];
      const body: Hole[] = [];
      for (let k = 1; k < s; k++) body.push(p.dir === 'v' ? [x, y + k] : [x + k, y]);
      return { leads: p.flip ? [end, [x, y]] : [[x, y], end], body };
    }
  }
}

/** The holes a link's wire passes over (between its ends). */
export function linkBody(l: Link): Hole[] {
  const out: Hole[] = [];
  const [dx, dy] = [Math.sign(l.b[0] - l.a[0]), Math.sign(l.b[1] - l.a[1])];
  for (let h: Hole = [l.a[0] + dx, l.a[1] + dy]; h[0] !== l.b[0] || h[1] !== l.b[1]; h = [h[0] + dx, h[1] + dy]) out.push(h);
  return out;
}

export interface Lead { at: Hole; net: string; item: number; pin: number }

/** Every lead on the board: parts' and links' (links are item −1 − index). */
export function leadsOf(spec: BoardSpec, b: Board): Lead[] {
  const out: Lead[] = [];
  spec.items.forEach((it, i) => footprint(it, b.places[i]).leads.forEach((at, k) => out.push({ at, net: it.pins[k].net, item: i, pin: k })));
  b.links.forEach((l, i) => { out.push({ at: l.a, net: l.net, item: -1 - i, pin: 0 }, { at: l.b, net: l.net, item: -1 - i, pin: 1 }); });
  return out;
}

/** Cuts the strips need: one between neighbouring leads of different nets (next to the left one). */
export function cutsFor(spec: BoardSpec, b: Board): Hole[] {
  const rows = new Map<number, Lead[]>();
  for (const l of leadsOf(spec, b)) rows.set(l.at[1], [...(rows.get(l.at[1]) ?? []), l]);
  const cuts: Hole[] = [];
  for (const [y, ls] of rows) {
    ls.sort((p, q) => p.at[0] - q.at[0]);
    for (let i = 1; i < ls.length; i++) if (ls[i].net !== ls[i - 1].net) cuts.push([ls[i - 1].at[0] + 1, y]);
  }
  return cuts;
}

export interface CheckResult {
  ok: boolean;
  problems: string[];
  /** Nets checked (the spec's, including unused chip pins kept apart). */
  nets: number;
}

const k = (h: Hole) => `${h[0]},${h[1]}`;
const label = (spec: BoardSpec, l: Lead) => (l.item >= 0 ? `${spec.items[l.item].ref}${spec.items[l.item].pins.length > 2 ? ` pin ${spec.items[l.item].pins[l.pin].label ?? l.pin + 1}` : ''}` : 'a link');

/** Which piece of copper a hole is on: strips conduct between holes unless cut, links join their ends. */
export function conductors(b: Pick<Board, 'cols' | 'rows' | 'links' | 'cuts'>): (h: Hole) => string {
  const parent = new Map<string, string>();
  const find = (a: string): string => { let p = parent.get(a) ?? a; if (p !== a) { p = find(p); parent.set(a, p); } return p; };
  const union = (a: string, c: string) => { const ra = find(a), rc = find(c); if (ra !== rc) parent.set(ra, rc); };
  const cut = new Set(b.cuts.map(k));
  for (let y = 0; y < b.rows; y++) for (let x = 0; x + 1 < b.cols; x++) if (!cut.has(k([x, y])) && !cut.has(k([x + 1, y]))) union(k([x, y]), k([x + 1, y]));
  for (const l of b.links) union(k(l.a), k(l.b));
  return h => find(k(h));
}

/**
 * What the copper connects, from scratch: strips conduct between holes unless cut, links join their ends.
 * Then each spec net's leads must all be on one conductor, different nets on different ones, and no two
 * leads (or a lead and a part's body) in one hole.
 */
export function checkBoard(spec: BoardSpec, b: Board): CheckResult {
  const problems: string[] = [];
  const root = conductors(b), cut = new Set(b.cuts.map(k));

  const leads = leadsOf(spec, b), taken = new Map<string, string>();
  for (const l of leads) {
    const [x, y] = l.at, who = label(spec, l);
    if (x < 0 || y < 0 || x >= b.cols || y >= b.rows) problems.push(`${who} is off the board.`);
    if (cut.has(k(l.at))) problems.push(`${who} is in a cut hole.`);
    if (taken.has(k(l.at))) problems.push(`${who} and ${taken.get(k(l.at))} share a hole.`);
    taken.set(k(l.at), who);
  }
  // Bodies (and link wires) lie over holes: nothing else may use those holes.
  const over = new Map<string, string>();
  const cover = (h: Hole, who: string) => {
    if (taken.has(k(h))) problems.push(`${taken.get(k(h))} is under ${who}.`);
    if (over.has(k(h))) problems.push(`${who} and ${over.get(k(h))} overlap.`);
    over.set(k(h), who);
  };
  // Under a chip: links may end or run there, but no part's lead or body.
  const chipOver = new Map<string, string>();
  spec.items.forEach((it, i) => {
    for (const h of footprint(it, b.places[i]).under ?? []) {
      if (chipOver.has(k(h))) problems.push(`${it.ref} and ${chipOver.get(k(h))} overlap.`);
      chipOver.set(k(h), it.ref);
    }
  });
  for (const l of leads) if (l.item >= 0 && chipOver.has(k(l.at))) problems.push(`${label(spec, l)} is under ${chipOver.get(k(l.at))}.`);
  spec.items.forEach((it, i) => {
    for (const h of footprint(it, b.places[i]).body) {
      cover(h, it.ref);
      if (chipOver.has(k(h))) problems.push(`${it.ref} and ${chipOver.get(k(h))} overlap.`);
    }
  });
  for (const l of b.links) for (const h of linkBody(l)) cover(h, 'a link');

  const byNet = new Map<string, Lead[]>();
  for (const l of leads) byNet.set(l.net, [...(byNet.get(l.net) ?? []), l]);
  const owner = new Map<string, string>();
  for (const [net, ls] of byNet) {
    const roots = new Set(ls.map(l => root(l.at)));
    if (roots.size > 1) problems.push(`${netName(spec, net)} is split: ${ls.filter(l => l.item >= 0).map(l => label(spec, l)).join(', ')} aren't all connected.`);
    for (const r of roots) {
      if (owner.has(r) && owner.get(r) !== net) problems.push(`${netName(spec, net)} and ${netName(spec, owner.get(r)!)} are shorted together.`);
      owner.set(r, net);
    }
  }
  return { ok: problems.length === 0, problems: [...new Set(problems)], nets: byNet.size };
}

/** A readable name for a net: a pad's label, else the parts on it. */
export function netName(spec: BoardSpec, net: string): string {
  const pad = spec.items.find(it => it.shape === 'pad' && it.pins[0].net === net);
  if (pad) return `The ${pad.ref} net`;
  const on = spec.items.filter(it => it.shape !== 'pad' && it.pins.some(p => p.net === net)).map(it => it.ref);
  return net.startsWith('nc:') ? 'An unused pin' : `The net of ${on.slice(0, 3).join(', ')}${on.length > 3 ? '…' : ''}`;
}
