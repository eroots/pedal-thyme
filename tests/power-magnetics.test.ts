import { describe, expect, it } from 'vitest';
import { dcOp } from '../src/engine/dc';
import { BJT_MODELS } from '../src/engine/semis';
import { bomRows } from '../src/builder/files';
import { simulate } from '../src/builder/sim';
import { exportAsc } from '../src/ltspice/export';
import { boardSpec } from '../src/vero/spec';
import { sch } from '../src/schematic/build';
import { extract } from '../src/schematic/extract';

const db = (x: number) => 20 * Math.log10(x);

/** Input → 10 kΩ → TY-141P primary (1–3); secondary (4–6) into a 10 kΩ load at the output. */
function transformerCircuit(ct = false) {
  const b = sch().IN(0, 0).R('R1', 30, 0, 0, 10e3)
    .part('XFMR', 'T1', 90, 20, 0, undefined, { props: { model: 'TY-141P' } })
    .GND(60, 40).GND(120, 40)
    .wire([120, 0], [180, 0]).OUT(180, 0).R('RL', 180, 30, 90, 10e3).GND(180, 60);
  if (ct) b.wire([60, 20], [40, 20]).R('RC', 40, 50, 90, 1e6).GND(40, 80);
  return b.build();
}

describe('transformer', () => {
  it('passes the band 1 : 1 less its winding resistance, and rolls off the bass through its inductance', () => {
    const ex = extract(transformerCircuit());
    expect(ex.issues.filter(i => i.severity === 'error')).toEqual([]);
    const out = simulate(ex, [], [30, 1000], null).out.mag;
    // 10k source and load: half the signal, less the 820 Ω + 1070 Ω of copper (Triad: < 1.5 dB insertion loss).
    const ideal = db(10e3 / (20e3 + 820 + 1070));
    expect(out[1]).toBeCloseTo(ideal, 0);
    expect(out[1] - db(0.5)).toBeGreaterThan(-1.5);
    expect(out[0]).toBeLessThan(out[1] - 3);
  });
  it('isolates DC: the windings only conduct along themselves', () => {
    const ex = extract(transformerCircuit());
    const op = dcOp(ex.netlist);
    expect(op.ok).toBe(true);
    expect(ex.issues.filter(i => /no DC path/.test(i.message))).toEqual([]);
  });
  it('is wired to pads on the veroboard, listed as a transformer, and noted as not exported to LTspice', () => {
    const s = boardSpec(transformerCircuit());
    expect(s.items.some(it => it.kind === 'XFMR')).toBe(false);
    expect(s.items.filter(it => it.shape === 'pad').map(it => it.ref).join(' ')).toContain('T1 1');
    expect(bomRows(transformerCircuit()).find(r => r.part === 'Audio transformer')?.value).toBe('TY-141P');
    expect(exportAsc(transformerCircuit())).toContain("T1 (TY-141P transformer) isn't exported");
  });
  it('leaves an unused centre tap alone', () => {
    const ex = extract(transformerCircuit());
    expect(ex.issues.filter(i => /not connected/.test(i.message))).toEqual([]);
    const a = simulate(ex, [], [1000], null).out.mag[0], b = simulate(extract(transformerCircuit(true)), [], [1000], null).out.mag[0];
    expect(Math.abs(a - b)).toBeLessThan(0.05);
  });
});

describe('charge pump', () => {
  /** 9 V into an LT1054 in its 'in' pin; a load from its output to ground. */
  const pump = (doubler: boolean, load: number) => sch()
    .part('SUPPLY', 'V1', -40, 0, 0, 9, { props: { name: '9V' } }).wire([-40, 0], [-40, 0])
    .part('PUMP', 'U1', 0, 0, 0, undefined, { props: { model: 'LT1054', ...(doubler ? { doubler: true } : {}) } })
    .GND(0, 30).wire([40, 0], [80, 0]).R('RL', 80, 30, 90, load).GND(80, 60)
    .IN(-200, 100).R('R1', -170, 100, 0, 1e3).wire([-140, 100], [-100, 100]).OUT(-100, 100).R('R2', -100, 130, 90, 1e3).GND(-100, 160)
    .build();
  const vOut = (doubler: boolean, load: number) => {
    const ex = extract(pump(doubler, load)), op = dcOp(ex.netlist);
    expect(op.ok).toBe(true);
    return op.v(ex.pinNet.get('U1:out')!);
  };
  it('inverts the supply, sagging through its 10 Ω output resistance', () => {
    expect(vOut(false, 1e6)).toBeCloseTo(-9, 2);
    expect(vOut(false, 1e3)).toBeCloseTo(-9 * 1e3 / 1010, 2);
  });
  it('doubles it, less two diode drops', () => {
    expect(vOut(true, 1e6)).toBeCloseTo(16.8, 1);
  });
  it('goes on the veroboard as an 8-pin chip with its pump capacitor (a doubler is wired off the board)', () => {
    const s = boardSpec(pump(false, 1e3)), u = s.items.find(it => it.kind === 'PUMP')!;
    const ex = extract(pump(false, 1e3));
    expect(u.shape).toBe('dip8');
    expect([u.pins[7].net, u.pins[2].net, u.pins[4].net]).toEqual([ex.pinNet.get('U1:in'), '0', ex.pinNet.get('U1:out')]);
    const cap = s.items.find(it => it.id === 'pump:U1')!;
    expect(cap.pins.map(q => q.net)).toEqual([u.pins[1].net, u.pins[3].net]);
    const d = boardSpec(pump(true, 1e3));
    expect(d.items.some(it => it.kind === 'PUMP')).toBe(false);
    expect(d.items.filter(it => it.shape === 'pad').map(it => it.ref).join(' ')).toContain('U1 OUT');
  });
  it('is in the parts list, and exports to LTspice as an ideal controlled source', () => {
    expect(bomRows(pump(false, 1e3)).find(r => r.part === 'Charge pump')).toMatchObject({ value: 'LT1054', refs: ['U1'] });
    const asc = exportAsc(pump(false, 1e3));
    expect(asc.replace(/\r/g, '')).toMatch(/SYMBOL e .*\nSYMATTR InstName U1\nSYMATTR Value 1/);
  });
});

describe('transistor library', () => {
  it('has the requested parts, germanium ones as approximate PNPs', () => {
    for (const k of ['OC71', 'NKT275', 'GT308B', 'MP16B', 'MP40A', '1T313V']) expect(BJT_MODELS[k]).toMatchObject({ pol: 'pnp', approx: true });
    expect(BJT_MODELS.BC549C.pol).toBe('npn');
  });
});

describe('germanium gain and leakage', () => {
  /** A PNP with its emitter at ground and its collector through Rc to −9 V; its base fed through Rb from −9 V (or left open). */
  const stage = (props: Record<string, unknown>, rc = 1e3, baseR?: number) => {
    const b = sch().IN(-300, 0).R('Rin', -270, 0, 0, 1e3).wire([-240, 0], [-200, 0]).OUT(-200, 0).R('Rl', -200, 30, 90, 1e3).GND(-200, 60)
      .part('PNP', 'Q1', 0, 0, 0, undefined, { props: { model: 'OC71', ...props } })
      .GND(10, 30).R('Rc', 10, -60, 90, rc).part('SUPPLY', 'V1', 10, -90, 0, -9, { props: { name: '-9V' } });
    if (baseR) b.R('Rb', -30, 30, 90, baseR).part('SUPPLY', 'V2', -30, 60, 180, -9, { props: { name: '-9V' } });
    return b.build();
  };
  const op = (doc: ReturnType<typeof stage>, rc = 1e3) => {
    const ex = extract(doc), r = dcOp(ex.netlist);
    expect(r.ok).toBe(true);
    const q = ex.netlist.elements.find(e => e.type === 'Q')!;
    return { ic: (9 + r.v(ex.pinNet.get('Q1:c')!)) / rc, d: r.devices.get(q) as { beta: number; vce: number } };
  };
  /** Collector current with the base open, its collector at about −4.5 V. */
  const iceo = (props: Record<string, unknown>, expect: number) => op(stage(props, 4.5 / expect), 4.5 / expect).ic;
  it('with its base open, draws its leakage (Iceo) through the collector: the typical one, or its own', () => {
    expect(iceo({}, 150e-6) / 150e-6).toBeCloseTo(1, 1);
    expect(iceo({ leak: 400e-6 }, 400e-6) / 400e-6).toBeCloseTo(1, 1);
  });
  it('uses its own gain when set (as measured at 4.5 V), and the type’s typical gain otherwise', () => {
    const at = (r: { d: { beta: number; vce: number } }) => r.d.beta * (1 + 4.5 / 30) / (1 + Math.abs(r.d.vce) / 30);
    expect(at(op(stage({ leak: 0 }, 1e3, 1e6))) / 47).toBeCloseTo(1, 1);
    expect(at(op(stage({ hfe: 90, leak: 0 }, 1e3, 1e6))) / 90).toBeCloseTo(1, 1);
  });
  it('lists the gain and leakage to pick for, and exports its gain as a model of its own', () => {
    const doc = stage({ hfe: 62, leak: 120e-6 });
    expect(bomRows(doc).find(r => r.refs.includes('Q1'))!.notes).toMatch(/hFE 62; leakage 120 µA/);
    const asc = exportAsc(doc);
    expect(asc).toContain('SYMATTR Value OC71_b_62');
    // The model's own gain (at Vce = 0) is a little lower than the 62 measured at 4.5 V.
    expect(asc).toMatch(/\.model OC71_b_62\S* PNP\(.*Bf=53\.9/);
    expect(asc).toContain("Q1's leakage (120 µA Iceo) isn't exported");
  });
  it('leaves silicon parts as they are', () => {
    const doc = sch().part('NPN', 'Q1', 0, 0, 0, undefined, { props: { model: '2N3904', hfe: 50, leak: 1e-3 } }).build();
    expect(extract(doc).netlist.elements.filter(e => e.type !== 'Q')).toEqual([]);
    expect(extract(doc).netlist.elements.find(e => e.type === 'Q')).toMatchObject({ model: '2N3904' });
  });
});
