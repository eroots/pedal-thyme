import { describe, expect, it } from 'vitest';
import { makeProject, parseProject } from '../src/builder/files';
import { TEMPLATES } from '../src/builder/templates';
import type { Schematic } from '../src/schematic/types';
import { layoutSet, packLayout, restoreLayout, sanitizeLayouts, withLayoutSet, type Restored, type SavedLayout, type SavedLayouts } from '../src/vero/saved';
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

  it('treats caps as polarised only when drawn so, with a note for big ones that are not', () => {
    const doc = TEMPLATES.find(t => t.id === 'rat')!.build(), s = boardSpec(doc);
    const big = s.items.filter(it => it.kind === 'C' && it.shape === 'standing');
    expect(big.length).toBeGreaterThan(0);
    expect(big.some(it => it.polarized || it.pins.some(p => p.label))).toBe(false);
    const over = doc.parts.filter(p => p.kind === 'C' && (p.value ?? 0) > 1e-6).map(p => p.ref!);
    const note = s.notes.find(n => /not marked polarised/.test(n))!;
    expect(over.length).toBeGreaterThan(0);
    for (const ref of over) expect(note).toContain(`${ref} (`);
    // Ticked, they drop out of the note.
    const ticked = { ...doc, parts: doc.parts.map(p => (p.kind === 'C' && (p.value ?? 0) > 1e-6 ? { ...p, props: { ...p.props, polar: true } } : p)) };
    expect(boardSpec(ticked).notes.some(n => /not marked polarised/.test(n))).toBe(false);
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

describe('layouts kept with the schematic', () => {
  const doc0 = () => TEMPLATES.find(t => t.id === 'rat')!.build();
  const layout = (doc: Schematic, upright = false) => {
    const plain = boardSpec(doc), s = upright ? standUpright(plain) : plain, r = generateLayout(s, { seed: 1, runs: 1, effort: 0.5 });
    expect(r.check.problems).toEqual([]);
    return { r, saved: packLayout(s, r.board, upright) };
  };
  const fits = (doc: Schematic, l: SavedLayout) => {
    const r = restoreLayout(boardSpec(doc), l);
    expect('problem' in r ? r.problem : '').toBe('');
    return r as Restored;
  };
  const unfit = (doc: Schematic, l: SavedLayout) => (restoreLayout(boardSpec(doc), l) as { problem?: string }).problem;

  it('survive a project file: the same board comes back, verified', () => {
    const doc = doc0(), { r, saved } = layout(doc, true);
    const held: SavedLayouts = { picks: [0], seed: 7, layouts: [saved] };
    const back = parseProject(JSON.stringify(makeProject('Rat', doc, undefined, undefined, null, held)));
    expect(back.vero).toEqual(held);
    const got = fits(back.schematic, back.vero!.layouts[0]);
    expect(got.check.ok).toBe(true);
    expect(got.spec.items.filter(it => it.kind === 'R').every(it => it.shape === 'standing')).toBe(true);
    expect(got.board.places.map(p => [p.x, p.y])).toEqual(r.board.places.map(p => [p.x, p.y]));
    expect(got.board.links.map(l => l.net)).toEqual(r.board.links.map(l => l.net));
    expect(got.board.cuts).toEqual(r.board.cuts);
    // Older files have none.
    expect(parseProject(JSON.stringify(makeProject('Rat', doc))).vero).toBeUndefined();
  }, 30000);

  it('still fit after changes that leave the connections alone, showing the new value', () => {
    const doc = doc0(), { saved } = layout(doc);
    const r1 = doc.parts.find(p => p.kind === 'R')!;
    const edited: Schematic = { ...doc, parts: doc.parts.map(p => (p === r1 ? { ...p, value: 12345, ref: 'R99' } : p)) };
    expect(fits(edited, saved).spec.items.find(it => it.id === r1.id)!.value).toBe(boardSpec(edited).items.find(it => it.id === r1.id)!.value);
    // The net names follow the order of the parts: a different order must not matter.
    const reordered: Schematic = { ...doc, parts: doc.parts.slice().reverse(), wires: doc.wires.slice().reverse() };
    expect(fits(reordered, saved).check.ok).toBe(true);
    // A knob's name only labels its pads.
    const pot = doc.parts.find(p => p.kind === 'POT')!;
    expect(fits({ ...doc, parts: doc.parts.map(p => (p === pot ? { ...p, props: { ...p.props, knob: 'Renamed' } } : p)) }, saved).spec.items.some(it => /^Renamed/.test(it.ref))).toBe(true);
  }, 30000);

  it('never pass as verified once the schematic no longer matches', () => {
    const doc = doc0(), { saved } = layout(doc);
    const gone = doc.parts.find(p => p.kind === 'R')!;
    expect(unfit({ ...doc, parts: doc.parts.filter(p => p !== gone) }, saved)).toBeTruthy();
    expect(unfit({ ...doc, parts: [...doc.parts, { ...gone, id: 'new', x: gone.x + 2000, y: gone.y + 2000 }] }, saved)).toMatch(/isn't on the board/);
    // Two parts' places swapped, as if the wiring had changed: the copper no longer makes the nets.
    const [a, b] = saved.parts.filter(p => p[0] !== saved.parts[0][0] && p[4] > 0).slice(0, 2);
    const mixed: SavedLayout = { ...saved, parts: saved.parts.map(p => (p === a ? [p[0], b[1], b[2], b[3], b[4], b[5]] : p === b ? [p[0], a[1], a[2], a[3], a[4], a[5]] : p)) };
    expect(unfit(doc, mixed)).toBeTruthy();
    const cutless: SavedLayout = { ...saved, cuts: saved.cuts.slice(1) };
    // Saved the other way round (pin order used to follow a cap's DC voltages): turned round, still fine.
    const turned: SavedLayout = { ...saved, parts: saved.parts.map(p => (p === a ? [p[0], p[1], p[2], p[3], p[4], !p[5]] : p)) };
    expect(fits(doc, turned).check.ok).toBe(true);
    expect(unfit(doc, cutless)).toMatch(/shorted/);
  }, 30000);

  it('are rebuilt with checked types when they come from a file', () => {
    const good: SavedLayout = { upright: false, cols: 4, rows: 4, parts: [['r', 0, 0, 'v', 2, false]], pads: [[0, 3]], links: [[[1, 0], [1, 2]]], cuts: [[2, 0]] };
    const held = (l: unknown) => sanitizeLayouts({ picks: [0], seed: 3, layouts: [l] });
    expect(held(good)?.layouts[0]).toEqual(good);
    // A crooked link would never end when walked along.
    expect(held({ ...good, links: [[[0, 0], [1, 2]]] })).toBeNull();
    expect(held({ ...good, links: [[[1, 1], [1, 1]]] })).toBeNull();
    expect(held({ ...good, cuts: [[99, 0]] })).toBeNull();
    expect(held({ ...good, cols: 1e9 })).toBeNull();
    expect(held({ ...good, parts: [['r', 0.5, 0, 'v', 2, false]] })).toBeNull();
    expect(held({ ...good, parts: [['r', 0, 0, '<script>', 2, false]] })).toBeNull();
    expect(sanitizeLayouts({ layouts: [] })).toBeNull();
    expect(sanitizeLayouts('nonsense')).toBeNull();
    expect(sanitizeLayouts({ picks: [5], seed: -1, layouts: [good] })).toMatchObject({ picks: [], seed: 1 });
    // At most one choice per set; files from before the two sets had a single pick.
    const up = { ...good, upright: true };
    expect(sanitizeLayouts({ picks: [0, 1, 2], seed: 2, layouts: [good, { ...good }, up] })?.picks).toEqual([0, 2]);
    expect(sanitizeLayouts({ pick: 1, seed: 2, layouts: [good, up] })?.picks).toEqual([1]);
    // A bad part of a file doesn't stop the rest of it opening.
    const doc = doc0();
    expect(parseProject(JSON.stringify({ ...makeProject('Rat', doc), vero: { layouts: [{ ...good, links: [[[0, 0], [1, 2]]] }] } })).vero).toBeUndefined();
  });

  it('keep flat and upright layouts as two sets, each with its own choice', () => {
    const flat = (k: number): SavedLayout => ({ upright: false, cols: 4 + k, rows: 4, parts: [], pads: [], links: [], cuts: [] });
    const up = (k: number): SavedLayout => ({ ...flat(k), upright: true });
    let s = withLayoutSet(null, true, [up(1), up(2)], undefined, 5);
    s = withLayoutSet(s, false, [flat(1), flat(2), flat(3)], undefined, 9);
    s = withLayoutSet(s, true, layoutSet(s, true).layouts, layoutSet(s, true).layouts[1], 9);
    expect(layoutSet(s, true)).toEqual({ layouts: [up(1), up(2)], pick: up(2) });
    expect(layoutSet(s, false).layouts).toEqual([flat(1), flat(2), flat(3)]);
    // Choosing in one set leaves the other's choice alone.
    s = withLayoutSet(s, false, layoutSet(s, false).layouts, layoutSet(s, false).layouts[2], 9);
    expect(layoutSet(s, false).pick).toEqual(flat(3));
    expect(layoutSet(s, true).pick).toEqual(up(2));
    // And it survives a file.
    expect(sanitizeLayouts(JSON.parse(JSON.stringify(s)))).toEqual(s);
  });

  it('the layout chosen stays among the choices, even if others beat it', () => {
    const board = (cols: number, rows: number, links: number): GenerateResult => ({
      board: { cols, rows, places: [{ x: cols, y: rows, dir: 'v', span: links, flip: false }], links: Array.from({ length: links }, () => ({ net: 'n', a: [0, 0], b: [0, 1] })), cuts: [] },
      check: { ok: true, problems: [], nets: 1 }, cost: 0, hard: 0, unlinked: 0,
    });
    const mine = board(20, 20, 20), better = [board(10, 10, 1), board(11, 11, 2), board(12, 12, 3), board(13, 13, 4)];
    const got = chooseLayouts([mine, ...better], 3, mine);
    expect(got).toHaveLength(3);
    expect(got.map(c => c.r)).toContain(mine);
    expect(got[0].r).toBe(better[0]);
  });
});
