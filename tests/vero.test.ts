import { describe, expect, it } from 'vitest';
import { TEMPLATES } from '../src/builder/templates';
import { GND } from '../src/engine/netlist';
import { checkBoard, cutsFor, footprint, type Board } from '../src/vero/board';
import { chooseLayouts } from '../src/vero/choose';
import { generateLayout, type GenerateResult } from '../src/vero/generate';
import { cutList, veroSheet, veroSvg } from '../src/vero/render';
import { boardSpec, padLabel, standUpright, type BoardSpec } from '../src/vero/spec';

const spec = (id: string) => boardSpec(TEMPLATES.find(t => t.id === id)!.build());

describe('veroboard spec', () => {
  it('packs op-amps into a dual DIP with the implied supply pins, and labels transistor pinouts', () => {
    const s = spec('zendrive');
    const chip = s.items.find(it => it.shape === 'dip8')!;
    expect(chip.pins[3].net).toBe(GND); // pin 4: V−
    expect(chip.pins[7].net).toBe(s.supply); // pin 8: V+
    const q = s.items.find(it => it.shape === 'to92')!;
    expect(q.value).toBe('2N7000');
    expect(q.pins.map(p => p.label)).toEqual(['S', 'G', 'D']);
    expect(q.pinout).toMatch(/S G D/);
  });

  it('gives pots and jacks pads on their nets, the input on the left, and lists off-board-only wiring', () => {
    const s = spec('ts');
    const pads = s.items.filter(it => it.shape === 'pad');
    expect(pads.find(p => p.ref === 'Input')?.side).toBe('left');
    expect(pads.some(p => /^Ground/.test(p.ref))).toBe(true);
    expect(pads.some(p => /^Drive/.test(p.ref))).toBe(true);
    expect(s.offBoard.some(w => /Volume 2/.test(w) && /Output/.test(w))).toBe(true);
  });

  it('marks the + lead of an electrolytic from the DC voltages', () => {
    const s = spec('rat');
    const big = s.items.filter(it => it.kind === 'C' && it.shape === 'standing');
    expect(big.length).toBeGreaterThan(0);
    expect(big.some(it => it.polarized && it.pins[0].label === '+')).toBe(true);
  });

  it('places parts and pads along the signal path: input end on the left, output end on the right', () => {
    const s = spec('ts');
    const pad = (re: RegExp) => s.items.find(it => it.shape === 'pad' && re.test(it.ref))!;
    expect(pad(/^Input/).flow).toBe(0);
    expect(pad(/^Volume 3/)).toMatchObject({ side: 'right' }); // the volume pot feeds the output jack
    expect(pad(/^Volume 3/).flow).toBeGreaterThan(0.65);
    const flow = (ref: string) => s.items.find(it => it.ref === ref)!.flow!;
    expect(flow('C1')).toBeLessThan(flow('C7')); // input cap before the output cap
  });

  it('marks capacitors under 1 nF as ceramic discs', () => {
    const s = spec('ts');
    for (const it of s.items.filter(i => i.kind === 'C')) expect(!!it.ceramic, it.ref).toBe(/p$/.test(it.value));
    expect(s.items.some(it => it.ceramic)).toBe(true);
  });

  it('joins pad roles', () => {
    expect(padLabel(['Tone 1', 'Tone 2'])).toBe('Tone 1 & 2');
    expect(padLabel(['Ground', 'Volume 1'])).toBe('Ground, Volume 1');
  });

  it('refuses an ideal buffer', () => {
    const doc = TEMPLATES.find(t => t.id === 'lpb1')!.build();
    doc.parts.push({ id: 'b1', kind: 'BUF', ref: 'B1', x: 900, y: 900, rot: 0 });
    expect(boardSpec(doc).errors.join(' ')).toMatch(/ideal unity buffer/);
  });
});

describe('veroboard layouts', () => {
  for (const id of ['lpb1', 'fuzz', 'rat', 'zendrive']) {
    it(`${id}: a verified layout within 23 × 23`, () => {
      const s = spec(id), r = generateLayout(s, { seed: 1, runs: 1 });
      expect(r.check.problems).toEqual([]);
      expect(r.board.cols).toBeLessThanOrEqual(23);
      expect(r.board.rows).toBeLessThanOrEqual(23);
      // Ground and supply pads sit on the bottom and top strips.
      const pad = (net: string | undefined) => r.board.places[s.items.findIndex(it => it.shape === 'pad' && it.pins[0].net === net)];
      if (s.ground) expect(pad(s.ground).y).toBe(r.board.rows - 1);
      if (s.supply) expect(pad(s.supply).y).toBe(0);
      expect(veroSvg(s, r.board).svg).toMatch(/^<svg/);
      expect(cutList(r.board).cuts.length).toBe(r.board.cuts.length);
    }, 30000);
  }

  it('draws values only (black on white), and the cuts and links view beside the parts', () => {
    const s = spec('ts'), r = generateLayout(s, { seed: 1, runs: 1, effort: 0.5 });
    const texts = [...veroSvg(s, r.board).svg.matchAll(/<text class="vv"[^>]*>([^<]*)</g)].map(m => m[1]);
    for (const it of s.items.filter(i => i.shape !== 'pad')) {
      expect(texts, it.ref).toContain(it.value.replace(/&/g, '&amp;'));
      expect(texts, it.ref).not.toContain(it.ref);
    }
    const one = veroSheet(s, r.board, { cuts: false }), two = veroSheet(s, r.board, { cuts: true });
    expect(two.width).toBeGreaterThan(one.width * 1.8);
    expect(two.svg).toMatch(/Cuts and links/);
  }, 30000);

  it('keeps capacitor leads close (a gap of one or two holes) where it can', () => {
    for (const id of ['ts', 'rat']) {
      const s = spec(id), r = generateLayout(s, { seed: 1, runs: 1 });
      const caps = s.items.map((it, i) => ({ it, p: r.board.places[i] })).filter(c => c.it.kind === 'C');
      expect(caps.filter(c => c.p.span > 3).length, id).toBeLessThanOrEqual(1);
    }
  }, 60000);

  it('with resistors and diodes upright: leads may use neighbouring holes, and the layout still verifies', () => {
    const s = standUpright(spec('rat'));
    expect(s.items.filter(it => it.kind === 'R' || it.kind === 'D').every(it => it.shape === 'standing')).toBe(true);
    expect(s.items.filter(it => it.kind === 'C' && it.shape === 'axial').length).toBeGreaterThan(0); // small caps still lie
    const r = generateLayout(s, { seed: 1, runs: 1 });
    expect(r.check.problems).toEqual([]);
    expect(veroSvg(s, r.board).svg).toMatch(/<svg/);
  }, 30000);

  it('the checker catches a missing cut, a missing link and two leads in one hole', () => {
    const s = spec('rat'), r = generateLayout(s, { seed: 2, runs: 1 });
    expect(r.check.ok).toBe(true);
    const variant = (f: (b: Board) => void) => { const b: Board = JSON.parse(JSON.stringify(r.board)); f(b); return checkBoard(s, b); };
    expect(variant(b => b.cuts.pop()).problems.join(' ')).toMatch(/shorted/);
    if (r.board.links.length) expect(variant(b => b.links.pop()).problems.join(' ')).toMatch(/split/);
    const bad = variant(b => {
      // Put the first two-lead part's first lead on top of another part's lead.
      const i = s.items.findIndex(it => it.shape === 'axial'), j = s.items.findIndex((it, k) => k !== i && it.shape !== 'pad');
      const target = footprint(s.items[j], b.places[j]).leads[0], p = b.places[i];
      const lead0 = footprint(s.items[i], p).leads[0];
      p.x += target[0] - lead0[0]; p.y += target[1] - lead0[1];
    });
    expect(bad.problems.join(' ')).toMatch(/share a hole/);
  }, 30000);
});

describe('under a chip', () => {
  // A chip with pins 1 and 2 joined (a follower's output and − input), the other pins unused.
  const chipSpec = (extra: BoardSpec['items'] = []): BoardSpec => ({
    items: [{ id: 'u', ref: 'U1', shape: 'dip8', kind: 'OA', value: 'TL072', pins: Array.from({ length: 8 }, (_, k) => ({ net: k < 2 ? 'a' : `nc:${k}`, label: String(k + 1) })) }, ...extra],
    offBoard: [], notes: [], warnings: [], errors: [],
  });
  const place = (x: number, y: number, span = 0): Board['places'][number] => ({ x, y, dir: 'v', span, flip: false });

  it('a link may run under the chip, and its cut goes beside it', () => {
    const spec = chipSpec(), b: Board = { cols: 4, rows: 4, places: [place(0, 0)], links: [{ net: 'a', a: [1, 0], b: [1, 1] }], cuts: [] };
    b.cuts = cutsFor(spec, b);
    expect(b.cuts).toContainEqual([2, 0]); // pin 1's strip runs under the chip to the link, cut next to it
    expect(b.cuts).toContainEqual([1, 2]); // rows without a link: the first hole
    expect(checkBoard(spec, b).problems).toEqual([]);
  });

  it('but no part may', () => {
    const spec = chipSpec([{ id: 'r', ref: 'R1', shape: 'standing', kind: 'R', value: '1k', pins: [{ net: 'nc:2' }, { net: 'nc:3' }] }]);
    const b: Board = { cols: 4, rows: 4, places: [place(0, 0), place(1, 2, 1)], links: [], cuts: [] };
    b.cuts = cutsFor(spec, b);
    expect(checkBoard(spec, b).problems.join(' ')).toMatch(/R1 is under U1/);
  });

  it('layouts use the space under the chips', () => {
    let under = 0;
    for (const id of ['rat', 'zendrive', 'ts']) for (const seed of [1, 2]) {
      const s = spec(id), r = generateLayout(s, { seed, runs: 1 });
      expect(r.check.problems).toEqual([]);
      const holes = new Set(s.items.flatMap((it, i) => footprint(it, r.board.places[i]).under ?? []).map(h => `${h}`));
      under += r.board.links.filter(l => holes.has(`${l.a}`) || holes.has(`${l.b}`)).length;
    }
    expect(under).toBeGreaterThan(0);
  }, 120000);
});

describe('polarised capacitors', () => {
  it('stand up with + where drawn, and warn when the DC voltages say they are in backwards', async () => {
    const { dcOp } = await import('../src/engine/dc');
    const { extract } = await import('../src/schematic/extract');
    const doc = TEMPLATES.find(t => t.id === 'rat')!.build(), ex = extract(doc), op = dcOp(ex.netlist);
    const caps = doc.parts.filter(p => p.kind === 'C').map(p => ({ p, d: op.v(ex.pinNet.get(`${p.id}:1`)!) - op.v(ex.pinNet.get(`${p.id}:2`)!) }));
    const fwd = caps.find(c => c.d > 0.1)!, back = caps.find(c => c.d < -0.1)!;
    fwd.p.props = { ...fwd.p.props, polar: true };
    let s = boardSpec(doc);
    const it1 = s.items.find(it => it.id === fwd.p.id)!;
    expect(it1.shape).toBe('standing');
    expect(it1.pins[0]).toMatchObject({ net: ex.pinNet.get(`${fwd.p.id}:1`), label: '+' });
    expect(s.warnings.join(' ')).not.toMatch(new RegExp(`${fwd.p.ref} is drawn`));
    back.p.props = { ...back.p.props, polar: true };
    s = boardSpec(doc);
    expect(s.warnings.join(' ')).toMatch(new RegExp(`${back.p.ref} is drawn with its \\+ side at the lower DC voltage`));
  });
});

describe('choosing layouts to offer', () => {
  const layout = (cols: number, rows: number, links: number, ok = true, id = `${cols}x${rows}x${links}`): GenerateResult => ({
    board: { cols, rows, places: [{ x: 0, y: 0, dir: 'v', span: 2, flip: false, id } as never], links: Array.from({ length: links }, () => ({ net: 'n', a: [0, 0], b: [0, 1] })), cuts: [] },
    check: { ok, problems: ok ? [] : ['split'], nets: 1 }, cost: cols * rows, hard: 0, unlinked: ok ? 0 : 1,
  });

  it('offers the best all round, then the smallest, fewest strips and fewest links where they beat it', () => {
    const balanced = layout(15, 13, 6), smallest = layout(14, 12, 12), low = layout(24, 8, 9), same = layout(15, 13, 6);
    const got = chooseLayouts([balanced, layout(16, 13, 7), smallest, low, same, layout(10, 10, 0, false)]);
    expect(got.map(c => c.r)).toEqual([balanced, low, smallest]);
    expect(got.find(c => c.r === smallest)!.tags).toEqual(['smallest']);
    expect(got.find(c => c.r === low)!.tags).toEqual(['fewest strips']);
    expect(got.find(c => c.r === balanced)!.tags).toEqual(['fewest links']);
  });

  it('fills up with the next best all round, skipping repeats', () => {
    const a = layout(15, 13, 6), b = layout(16, 13, 7), c = layout(17, 13, 8);
    expect(chooseLayouts([c, a, layout(15, 13, 6), b]).map(ch => ch.r)).toEqual([a, b, c]);
  });

  it('offers the best unverified layout alone when none verify', () => {
    const got = chooseLayouts([layout(10, 10, 2, false), layout(9, 9, 2, false)]);
    expect(got).toHaveLength(1);
    expect(got[0].r.board.cols).toBe(9);
  });
});
