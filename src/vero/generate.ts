// Veroboard layout generator. Parts are placed by simulated annealing on the hole grid: each candidate is
// scored by working out its copper (strips cut between leads of different nets), joining each net's
// pieces with wire links (shortest first), and adding up what's wrong (hard rules), what couldn't be
// linked, the links and cuts, the board size (as the profile measures it), capacitors stretched apart and
// parts out of signal order. Moves shift a part, turn or stretch it, put a lead beside another of its net,
// swap two parts, move a part with its neighbours, or open or close a whole strip or column. Several seeded
// runs keep the best (one that links completely first); the result is then checked from scratch against
// the spec by `checkBoard`.
import { checkBoard, cutsFor, type Board, type CheckResult, type Hole, type Link, type Placement } from './board';
import type { BoardSpec } from './spec';

export interface GenerateOptions {
  /** Different seeds give different layouts. */
  seed?: number;
  /** How long to search, as a multiple of the default (longer searches find smaller boards). */
  effort?: number;
  /** Annealing steps per run, and runs. */
  steps?: number;
  runs?: number;
  /** What "small" means: see PROFILES. */
  profile?: Profile;
  /** Weight of the board's area (tuning; overrides the profile's). */
  area?: number;
  /** Weight of keeping ground and supply on the bottom and top strips (tuning). */
  rail?: number;
  /** Size to stay within (holes). */
  maxCols?: number;
  maxRows?: number;
  onProgress?: (fraction: number) => void;
}

export interface GenerateResult { board: Board; check: CheckResult; cost: number; hard: number; unlinked: number }

// The grid the annealer works on: big enough for any position it tries, with an offset for negatives.
const G = 72, O = 24;
const idx = (x: number, y: number) => (y + O) * G + (x + O);

function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => { a = (a + 0x6d2b79f5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}

// Cost weights.
const HARD = 1000, UNLINKED = 1500, LINK_LEN = 4, OVER = 150;
/** A ground lead off the bottom strip, or a supply lead off the top one (the usual layout). */
const RAIL = 3;
/** Per hole a capacitor's leads are further apart than two holes' gap (box and disc caps don't stretch). */
const CAP_SPAN = 30;
/** A part away from its place in the signal path (input on the left, output on the right), at worst. */
const FLOW = 8;
/** How often a step moves several parts at once (a strip or column opened or closed, or a group). */
const MANY = 0.12;
/** The share of the search that scores links by estimate, before routing them for real. */
const ESTIMATE = 0.3;

/**
 * What the search keeps small, beyond fitting the board size: per column (W) and strip (H), the area, and
 * per link and cut.
 * - compact: the fewest holes;
 * - strips: fewer, longer strips (a wide, low board);
 * - links: the fewest links and cuts, within the size.
 */
export type Profile = 'compact' | 'strips' | 'links';
export const PROFILES: Profile[] = ['compact', 'strips', 'links'];
const WEIGHTS: Record<Profile, { w: number; h: number; area: number; link: number; cut: number }> = {
  compact: { w: 8, h: 8, area: 1, link: 30, cut: 2 },
  strips: { w: 3, h: 18, area: 0.3, link: 30, cut: 2 },
  links: { w: 5, h: 5, area: 0.4, link: 70, cut: 5 },
};

interface Eval { cost: number; hard: number; unlinked: number; links: Link[]; x0: number; x1: number; y0: number; y1: number }

export function generateLayout(spec: BoardSpec, opt: GenerateOptions = {}): GenerateResult {
  const items = spec.items, n = items.length;
  const wt = WEIGHTS[opt.profile ?? 'compact'];
  const railW = opt.rail ?? RAIL, areaW = opt.area ?? wt.area;
  const maxCols = opt.maxCols ?? 23, maxRows = opt.maxRows ?? 23;
  const nets = new Map<string, number>();
  const netOf = items.map(it => it.pins.map(p => { if (!nets.has(p.net)) nets.set(p.net, nets.size); return nets.get(p.net)!; }));
  const netNames = [...nets.keys()];
  const shape = items.map(it => it.shape);
  const isPad = shape.map(s => s === 'pad');
  const gnd = spec.ground !== undefined ? nets.get(spec.ground)! : -1, sup = spec.supply !== undefined ? nets.get(spec.supply)! : -1;
  // The ground and supply pads sit on the bottom and top strips.
  const railPad = items.map((it, i) => (isPad[i] ? (netOf[i][0] === gnd ? 1 : netOf[i][0] === sup ? -1 : 0) : 0));
  const isCap = items.map(it => it.kind === 'C');
  const flow = items.map(it => it.flow ?? -1);
  const mid = new Float64Array(n); // each part's middle column

  // Scratch for evaluation.
  const stamp = new Int32Array(G * G), what = new Int32Array(G * G); // what: net + 1 for a lead, −1 for a body
  const chipStamp = new Int32Array(G * G); // holes under a chip: links may use them, parts may not
  let gen = 0;

  // State: per item x, y, dir (0 v, 1 h), span, flip. Pads use x as the side (0 left, 1 right).
  const X = new Int32Array(n), Y = new Int32Array(n), D = new Uint8Array(n), S = new Int32Array(n), F = new Uint8Array(n);

  const lx: number[] = [], ly: number[] = [], ln: number[] = [];
  const netLo = new Int32Array(nets.size), netHi = new Int32Array(nets.size);
  const rowLeads = new Map<number, { x: number; net: number }[]>();

  function evaluate(route: boolean, withLinks = false): Eval {
    gen++;
    let hard = 0, x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity, capSpan = 0;
    lx.length = 0; ly.length = 0; ln.length = 0;
    const lead = (x: number, y: number, net: number) => { lx.push(x); ly.push(y); ln.push(net); };
    const bodies: number[] = [], under: number[] = [];
    for (let i = 0; i < n; i++) {
      if (isPad[i]) continue;
      const x = X[i], y = Y[i], nets_ = netOf[i];
      switch (shape[i]) {
        case 'to92':
          for (let k = 0; k < 3; k++) lead(x, y + k, nets_[F[i] ? 2 - k : k]);
          x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y + 2);
          mid[i] = x;
          break;
        case 'dip8':
          for (let p = 0; p < 8; p++) {
            const left = p < 4, k = left ? p : 7 - p;
            if (F[i]) lead(left ? x + 3 : x, y + 3 - k, nets_[p]); else lead(left ? x : x + 3, y + k, nets_[p]);
          }
          for (let k = 0; k < 4; k++) under.push(x + 1, y + k, x + 2, y + k);
          x0 = Math.min(x0, x); x1 = Math.max(x1, x + 3); y0 = Math.min(y0, y); y1 = Math.max(y1, y + 3);
          mid[i] = x + 1.5;
          break;
        default: {
          const s = S[i], v = D[i] === 0, ex = v ? x : x + s, ey = v ? y + s : y;
          const a = F[i] ? 1 : 0;
          lead(x, y, nets_[a]); lead(ex, ey, nets_[1 - a]);
          for (let k = 1; k < s; k++) bodies.push(v ? x : x + k, v ? y + k : y);
          x0 = Math.min(x0, x); x1 = Math.max(x1, ex); y0 = Math.min(y0, y); y1 = Math.max(y1, ey);
          mid[i] = (x + ex) / 2;
          if (isCap[i] && s > 3) capSpan += s - 3;
        }
      }
    }
    if (!isFinite(x0)) { x0 = 0; x1 = 0; y0 = 0; y1 = 0; }
    // Ground and supply leads belong on the bottom and top strips.
    let offRail = 0;
    for (let j = 0; j < lx.length; j++) if ((ln[j] === gnd && ly[j] !== y1) || (ln[j] === sup && ly[j] !== y0)) offRail++;
    // Pads at the ends of the strips: one column beyond the parts on their side.
    let padL = false, padR = false;
    for (let i = 0; i < n; i++) {
      if (!isPad[i]) continue;
      if (railPad[i]) Y[i] = railPad[i] > 0 ? y1 : y0;
      const right = X[i] === 1, x = right ? x1 + 1 : x0 - 1;
      if (right) padR = true; else padL = true;
      lead(x, Y[i], netOf[i][0]);
      y0 = Math.min(y0, Y[i]); y1 = Math.max(y1, Y[i]);
    }
    const bx0 = padL ? x0 - 1 : x0, bx1 = padR ? x1 + 1 : x1;

    // Claims: leads, then bodies.
    for (let j = 0; j < lx.length; j++) {
      const h = idx(lx[j], ly[j]);
      if (h < 0 || h >= G * G) { hard += 5; continue; }
      if (stamp[h] === gen) hard++; else { stamp[h] = gen; what[h] = ln[j] + 1; }
    }
    for (let j = 0; j < bodies.length; j += 2) {
      const h = idx(bodies[j], bodies[j + 1]);
      if (h < 0 || h >= G * G) { hard += 5; continue; }
      if (stamp[h] === gen) hard++; else { stamp[h] = gen; what[h] = -1; }
    }
    // Under a chip: no other part, but links may end and run there (flat under the chip or its socket).
    for (let j = 0; j < under.length; j += 2) {
      const h = idx(under[j], under[j + 1]);
      if (h < 0 || h >= G * G) { hard += 5; continue; }
      if (stamp[h] === gen || chipStamp[h] === gen) hard++; else chipStamp[h] = gen;
    }

    // Strips: leads by row, in order; neighbours of different nets need a hole between them to cut.
    rowLeads.clear();
    for (let j = 0; j < lx.length; j++) {
      let r = rowLeads.get(ly[j]);
      if (!r) { r = []; rowLeads.set(ly[j], r); }
      r.push({ x: lx[j], net: ln[j] });
    }
    let cuts = 0;
    // Pieces of copper: per row, runs of one net's leads.
    const frags: { net: number; row: number }[] = [];
    const fragAt = new Map<number, Int32Array>(); // row → fragment index per lead (sorted order)
    for (const [row, r] of rowLeads) {
      r.sort((a, b) => a.x - b.x);
      const fa = new Int32Array(r.length);
      for (let j = 0; j < r.length; j++) {
        if (j > 0 && r[j].net === r[j - 1].net) { fa[j] = fa[j - 1]; continue; }
        if (j > 0) { cuts++; if (r[j].x - r[j - 1].x < 2) hard++; }
        fa[j] = frags.length; frags.push({ net: r[j].net, row });
      }
      fragAt.set(row, fa);
    }

    // Join each net's pieces with links, shortest first.
    const parent = new Int32Array(frags.length).map((_, i) => i);
    const find = (a: number): number => { while (parent[a] !== a) { parent[a] = parent[parent[a]]; a = parent[a]; } return a; };
    const count = new Map<number, number>();
    for (const f of frags) count.set(f.net, (count.get(f.net) ?? 0) + 1);
    let need = 0;
    for (const c of count.values()) need += c - 1;
    const links: Link[] = [];
    let linkLen = 0, placed = 0;
    if (!route) {
      // Quick estimate while annealing: every piece to join costs a link, and the links' length is at
      // least the strips between each net's highest and lowest pieces.
      placed = need; need = 0;
      netLo.fill(1 << 30); netHi.fill(-(1 << 30));
      for (const f of frags) { if (f.row < netLo[f.net]) netLo[f.net] = f.row; if (f.row > netHi[f.net]) netHi[f.net] = f.row; }
      for (const [net, c] of count) if (c > 1) linkLen += Math.max(netHi[net] - netLo[net], c - 1);
    } else if (need > 0) {
      // Which piece of `net` a new lead at (x, row) would join, or −1 (taken hole, too close to another
      // net's lead, or no piece of that net to join).
      const joins = (x: number, row: number, net: number): number => {
        const h = idx(x, row);
        if (stamp[h] === gen) return -1;
        const r = rowLeads.get(row);
        if (!r) return -1;
        let lo = 0, hi = r.length;
        while (lo < hi) { const m = (lo + hi) >> 1; if (r[m].x < x) lo = m + 1; else hi = m; }
        const L = lo - 1, R = lo, fa = fragAt.get(row)!;
        let f = -1;
        if (L >= 0) { if (r[L].net === net) f = fa[L]; else if (x - r[L].x < 2) return -1; }
        if (R < r.length) { if (r[R].net === net) f = fa[R]; else if (r[R].x - x < 2) return -1; }
        return f;
      };
      // Every possible link: in each column, between consecutive holes where a lead would join a piece
      // of the same net (with nothing in the way). A hole can only join the copper either side of it.
      // Links placed open new routes (their ends are leads too), so if some are still missing, look again.
      for (let pass = 0, before = -1; pass < 3 && need > 0 && need !== before; pass++) {
        before = need;
        const cands: number[][] = []; // [len, x, ra, rb, net, fa, fb]
        const lastRow = new Int32Array(nets.size), lastFrag = new Int32Array(nets.size), lastEpoch = new Int32Array(nets.size).fill(-1);
        let epoch = 0;
        for (let x = bx0; x <= bx1; x++) {
          epoch++;
          for (let row = y0; row <= y1; row++) {
            if (stamp[idx(x, row)] === gen) { epoch++; continue; } // a link can't pass over a lead or a body
            const r = rowLeads.get(row);
            if (!r) continue;
            let lo = 0, hi = r.length;
            while (lo < hi) { const m = (lo + hi) >> 1; if (r[m].x < x) lo = m + 1; else hi = m; }
            const L = lo - 1, R = lo, fa = fragAt.get(row)!;
            const opts: number[] = [];
            if (L >= 0 && R < r.length && r[L].net === r[R].net) opts.push(L);
            else {
              if (L >= 0 && (R >= r.length || r[R].x - x >= 2)) opts.push(L);
              if (R < r.length && (L < 0 || x - r[L].x >= 2)) opts.push(R);
            }
            for (const o of opts) {
              const net = r[o].net, f = fa[o];
              if ((count.get(net) ?? 0) < 2) continue;
              if (lastEpoch[net] === epoch && lastFrag[net] !== f) cands.push([row - lastRow[net], x, lastRow[net], row, net, lastFrag[net], f]);
              lastEpoch[net] = epoch; lastRow[net] = row; lastFrag[net] = f;
            }
          }
        }
        cands.sort((a, b) => a[0] - b[0]);
        for (const [len, x, ra, rb, net, fa0, fb0] of cands) {
          if (need === 0) break;
          if (find(fa0) === find(fb0)) continue;
          let clear = true;
          for (let row = ra; row <= rb && clear; row++) if (stamp[idx(x, row)] === gen) clear = false;
          if (!clear) continue;
          // Earlier links may have changed these strips: the ends must still join the same pieces.
          const ja = joins(x, ra, net), jb = joins(x, rb, net);
          if (ja < 0 || jb < 0 || find(ja) !== find(fa0) || find(jb) !== find(fb0)) continue;
          parent[find(fa0)] = find(fb0);
          for (let row = ra; row <= rb; row++) { const h = idx(x, row); stamp[h] = gen; what[h] = row === ra || row === rb ? net + 1 : -1; }
          // The ends are leads of the net now: add them to their strips.
          for (const row of [ra, rb]) {
            const r = rowLeads.get(row)!, fa = fragAt.get(row)!, f = row === ra ? ja : jb;
            let at = 0;
            while (at < r.length && r[at].x < x) at++;
            r.splice(at, 0, { x, net });
            const nf = new Int32Array(r.length);
            nf.set(fa.subarray(0, at), 0); nf[at] = f; nf.set(fa.subarray(at), at + 1);
            fragAt.set(row, nf);
          }
          need--; placed++; linkLen += len;
          if (withLinks) links.push({ net: netNames[net], a: [x, ra], b: [x, rb] });
        }
      }
    }
    const W = bx1 - bx0 + 1, H = y1 - y0 + 1;
    let off = 0;
    for (let i = 0; i < n; i++) if (!isPad[i] && flow[i] >= 0) off += Math.abs((mid[i] - bx0) / Math.max(1, W - 1) - flow[i]);
    const cost = HARD * hard + UNLINKED * need + wt.link * placed + LINK_LEN * linkLen + wt.cut * cuts
      + railW * offRail + CAP_SPAN * capSpan + FLOW * off
      + wt.w * W + wt.h * H + areaW * W * H + OVER * (Math.max(0, W - maxCols) + Math.max(0, H - maxRows));
    return { cost, hard, unlinked: need, links, x0: bx0, x1: bx1, y0, y1 };

  }

  // A rough first placement: parts in a grid, in their spec order; pads down the sides.
  const rand = rng(opt.seed ?? 1);
  function init(): void {
    // Down the columns in signal order (input on the left), so each chip starts among its own parts.
    const parts = items.map((_, i) => i).filter(i => !isPad[i]);
    parts.sort((a, b) => (flow[a] < 0 ? 0.5 : flow[a]) - (flow[b] < 0 ? 0.5 : flow[b]));
    const rows = Math.ceil(Math.sqrt(parts.length / 1.2));
    parts.forEach((i, k) => {
      X[i] = Math.floor(k / rows) * 4; Y[i] = (k % rows) * 5;
      D[i] = 0; S[i] = shape[i] === 'standing' ? 1 : 2; F[i] = 0;
    });
    let l = 0, r = 0;
    items.forEach((it, i) => {
      if (!isPad[i]) return;
      const right = it.side === 'right' || (!it.side && rand() < 0.5);
      X[i] = right ? 1 : 0; Y[i] = right ? r++ * 2 : l++ * 2;
    });
  }

  // Where pin k of part i is, relative to the part's x, y (pads: none, they sit at the board's edge).
  const offset = (i: number, k: number): [number, number] => {
    switch (shape[i]) {
      case 'to92': return [0, F[i] ? 2 - k : k];
      case 'dip8': { const left = k < 4, kk = left ? k : 7 - k; return F[i] ? [left ? 3 : 0, 3 - kk] : [left ? 0 : 3, kk]; }
      default: return k === (F[i] ? 1 : 0) ? [0, 0] : D[i] === 0 ? [0, S[i]] : [S[i], 0];
    }
  };
  // Every pin on each net, to move a part's lead next to another lead of the same net.
  const netPins: [number, number][][] = [...nets.keys()].map(() => []);
  items.forEach((it, i) => it.pins.forEach((_, k) => netPins[netOf[i][k]].push([i, k])));
  const pinAt = (j: number, k: number, e: Eval): [number, number] => {
    if (isPad[j]) return [X[j] === 1 ? e.x1 : e.x0, Y[j]];
    const [dx, dy] = offset(j, k);
    return [X[j] + dx, Y[j] + dy];
  };
  /** Another pin on the same net as pin k of part i, or null. */
  const partner = (i: number, k: number): [number, number] | null => {
    const others = netPins[netOf[i][k]].filter(([j]) => j !== i);
    return others.length ? others[Math.floor(rand() * others.length)] : null;
  };

  const runs = opt.runs ?? 3, steps = opt.steps ?? Math.round(2500 * n * (opt.effort ?? 1));
  let best: { cost: number; state: Int32Array[]; eval: Eval } | null = null;
  const snapshot = () => [Int32Array.from(X), Int32Array.from(Y), Int32Array.from(D), Int32Array.from(S), Int32Array.from(F)];
  const restore = (s: Int32Array[]) => { X.set(s[0]); Y.set(s[1]); D.set(s[2]); S.set(s[3]); F.set(s[4]); };

  /** Rows (axis 1) or columns (axis 0) a part spans. */
  const extent = (i: number, axis: number): [number, number] => {
    const p = axis ? Y[i] : X[i];
    switch (shape[i]) {
      case 'to92': return axis ? [p, p + 2] : [p, p];
      case 'dip8': return [p, p + 3];
      default: return (D[i] === 0) === (axis === 1) ? [p, p + S[i]] : [p, p];
    }
  };
  /**
   * Take out strips (and columns) with nothing on them: parts and links over them get shorter. Kept only
   * if the board still routes completely and scores better.
   */
  function squeeze(): void {
    let base = evaluate(true);
    if (base.hard || base.unlinked) return;
    for (let pass = 0, improved = true; pass < 4 && improved; pass++) {
      improved = false;
      for (const axis of [1, 0]) {
        for (let c = (axis ? base.y1 : base.x1) - 1; c > (axis ? base.y0 : base.x0); c--) {
          const saved = snapshot();
          let ok = true;
          for (let i = 0; i < n && ok; i++) {
            if (isPad[i]) { if (axis) { if (Y[i] === c) ok = false; else if (Y[i] > c) Y[i]--; } continue; }
            const [from, to] = extent(i, axis);
            if (from > c) { if (axis) Y[i]--; else X[i]--; }
            else if (to >= c) {
              const along = (shape[i] === 'axial' || shape[i] === 'standing') && (D[i] === 0) === (axis === 1);
              if (along && from < c && to > c && S[i] > (shape[i] === 'standing' ? 1 : 2)) S[i]--;
              else ok = false;
            }
          }
          const next = ok ? evaluate(true) : null;
          if (next && !next.hard && !next.unlinked && next.cost < base.cost) { base = next; improved = true; }
          else restore(saved);
        }
      }
    }
  }

  /**
   * Open (delta 1) or close (delta −1) a strip or column after line `c` (axis 1 strips, 0 columns): what
   * lies beyond moves along, parts across the line stretch or shrink. False if something can't.
   */
  function shiftLine(axis: number, c: number, delta: number): boolean {
    for (let i = 0; i < n; i++) {
      if (isPad[i]) {
        if (!axis) continue;
        if (delta < 0 && Y[i] === c) return false;
        if (Y[i] > c) Y[i] += delta;
        continue;
      }
      const [from, to] = extent(i, axis);
      if (from > c) { if (axis) Y[i] += delta; else X[i] += delta; continue; }
      const across = delta > 0 ? to > c : to >= c && from <= c;
      if (!across) continue;
      const along = (shape[i] === 'axial' || shape[i] === 'standing') && (D[i] === 0) === (axis === 1);
      const min = shape[i] === 'standing' ? 1 : 2;
      if (!along || (delta < 0 && (from === c || to === c)) || S[i] + delta < min || S[i] + delta > 5) return false;
      S[i] += delta;
    }
    return true;
  }
  // The parts sharing a signal net (of a few pins) with each part: moved together as a group.
  const group = items.map((_, i) => {
    const out = new Set<number>([i]);
    if (isPad[i]) return [i];
    for (const net of netOf[i]) {
      if (net === gnd || net === sup || netPins[net].length > 6) continue;
      for (const [j] of netPins[net]) if (!isPad[j]) out.add(j);
    }
    return [...out];
  });

  const rank = (e: Eval) => e.cost + (e.unlinked || e.hard ? 1e7 : 0);
  /** One annealing step at temperature T: a random move, kept or undone. Returns the current score. */
  function anneal(cur: Eval, T: number, routed: boolean): Eval {
    const i = Math.floor(rand() * n);
    const old = [X[i], Y[i], D[i], S[i], F[i]];
    let j = -1, oldJ: number[] = [], saved: Int32Array[] | null = null;
    const mv = rand(), many = rand();
    if (many < MANY && !isPad[i]) {
      // Several parts at once: a strip or column opened or closed, or a part with its neighbours.
      saved = snapshot();
      let ok = true;
      if (many < MANY / 2) {
        const axis = rand() < 0.5 ? 1 : 0, lo = axis ? cur.y0 : cur.x0, hi = axis ? cur.y1 : cur.x1;
        ok = shiftLine(axis, Math.floor(lo + rand() * (hi - lo + 1)), rand() < 0.5 ? -1 : 1);
      } else {
        let dx = 0, dy = 0;
        while (!dx && !dy) { dx = Math.floor(rand() * 5) - 2; dy = Math.floor(rand() * 5) - 2; }
        for (const k of group[i]) { X[k] += dx; Y[k] += dy; }
      }
      if (!ok) { restore(saved); return cur; }
    } else if (isPad[i]) {
      const p = mv < 0.4 ? partner(i, 0) : null;
      if (p) Y[i] = pinAt(p[0], p[1], cur)[1]; // onto a strip its net is on
      else if (mv < 0.7) Y[i] += rand() < 0.5 ? -1 : 1;
      else if (mv < 0.85 && !items[i].side) X[i] = 1 - X[i];
      else Y[i] = Math.floor(cur.y0 + rand() * (cur.y1 - cur.y0 + 1));
    } else if (mv < 0.35) {
      // A lead onto a strip beside another lead of its net.
      const k = Math.floor(rand() * items[i].pins.length), p = partner(i, k);
      if (p) {
        if ((shape[i] === 'axial' || shape[i] === 'standing') && rand() < 0.3) { D[i] = rand() < 0.7 ? 0 : 1; F[i] = rand() < 0.5 ? 1 : 0; }
        if (shape[i] !== 'axial' && shape[i] !== 'standing' && rand() < 0.3) F[i] = 1 - F[i];
        const [px, py] = pinAt(p[0], p[1], cur), d = (rand() < 0.5 ? -1 : 1) * (1 + Math.floor(rand() * 3)), [ox, oy] = offset(i, k);
        X[i] = px + d - ox; Y[i] = py - oy;
      } else { X[i] += rand() < 0.5 ? -1 : 1; }
    } else if (mv < 0.55) {
      X[i] += Math.round((rand() - 0.5) * 4); Y[i] += Math.round((rand() - 0.5) * 4);
    } else if (mv < 0.65) {
      X[i] = Math.floor(cur.x0 - 1 + rand() * (cur.x1 - cur.x0 + 3)); Y[i] = Math.floor(cur.y0 - 1 + rand() * (cur.y1 - cur.y0 + 3));
    } else if (mv < 0.85) {
      if (shape[i] === 'axial' || shape[i] === 'standing') {
        const r = rand();
        if (r < 0.35) D[i] = 1 - D[i];
        else if (r < 0.7) S[i] = Math.max(shape[i] === 'standing' ? 1 : 2, Math.min(5, S[i] + (rand() < 0.5 ? -1 : 1)));
        else F[i] = 1 - F[i];
      } else F[i] = 1 - F[i];
    } else {
      // Swap with another part.
      j = Math.floor(rand() * n);
      if (j === i || isPad[j]) { j = -1; X[i] += rand() < 0.5 ? -1 : 1; }
      else { oldJ = [X[j], Y[j]]; X[i] = oldJ[0]; Y[i] = oldJ[1]; X[j] = old[0]; Y[j] = old[1]; }
    }
    const next = evaluate(routed);
    if (next.cost <= cur.cost || rand() < Math.exp((cur.cost - next.cost) / T)) {
      cur = next;
      // Routed scores are exact: keep the best seen, wherever the walk ends up (any board that links
      // completely before any that doesn't).
      if (routed && (!best || rank(cur) < best.cost)) best = { cost: rank(cur), state: snapshot(), eval: cur };
    } else if (saved) restore(saved);
    else {
      X[i] = old[0]; Y[i] = old[1]; D[i] = old[2]; S[i] = old[3]; F[i] = old[4];
      if (j >= 0) { X[j] = oldJ[0]; Y[j] = oldJ[1]; }
    }
    return cur;
  }

  // Up to two more runs while there's no board that links completely (a run can get stuck where the
  // last net can't be linked without rearranging a lot).
  const total = () => runs + (best && (best.eval.unlinked || best.eval.hard) ? 2 : 0);
  for (let run = 0; run < Math.min(total(), runs + 2); run++) {
    init();
    // Most steps score links by estimate; the last part routes them for real.
    let routed = false, cur = evaluate(false), T = 60;
    const T1 = 0.3, decay = Math.pow(T1 / T, 1 / steps);
    for (let step = 0; step < steps; step++, T *= decay) {
      if (!routed && step >= steps * ESTIMATE) { routed = true; cur = evaluate(true); }
      cur = anneal(cur, T, routed);
      if (opt.onProgress && step % 2000 === 0) opt.onProgress(Math.min(1, (run + step / steps) / runs));
    }
    cur = evaluate(true);
    if (!best || rank(cur) < best.cost) best = { cost: rank(cur), state: snapshot(), eval: cur };
  }

  restore(best!.state);
  squeeze();
  const ev = evaluate(true, true);
  // Shift to the board's own coordinates (top-left hole 0, 0).
  const places: Placement[] = items.map((it, i): Placement => {
    const x = isPad[i] ? (X[i] === 1 ? ev.x1 : ev.x0) : X[i];
    return { x: x - ev.x0, y: Y[i] - ev.y0, dir: D[i] === 1 ? 'h' : 'v', span: S[i], flip: F[i] === 1 };
  });
  const shift = (h: Hole): Hole => [h[0] - ev.x0, h[1] - ev.y0];
  const board: Board = { cols: ev.x1 - ev.x0 + 1, rows: ev.y1 - ev.y0 + 1, places, links: ev.links.map(l => ({ net: l.net, a: shift(l.a), b: shift(l.b) })), cuts: [] };
  board.cuts = cutsFor(spec, board);
  return { board, check: checkBoard(spec, board), cost: ev.cost, hard: ev.hard, unlinked: ev.unlinked };
}
