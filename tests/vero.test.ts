import { describe, expect, it } from 'vitest';
import { TEMPLATES } from '../src/builder/templates';
import { GND } from '../src/engine/netlist';
import { checkBoard, footprint, type Board } from '../src/vero/board';
import { generateLayout } from '../src/vero/generate';
import { cutList, veroSvg } from '../src/vero/render';
import { boardSpec, padLabel, standUpright } from '../src/vero/spec';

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
