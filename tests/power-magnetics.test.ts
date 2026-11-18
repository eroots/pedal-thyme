import { describe, expect, it } from 'vitest';
import { dcOp } from '../src/engine/dc';
import { BJT_MODELS } from '../src/engine/semis';
import { bomRows } from '../src/builder/files';
import { simulate } from '../src/builder/sim';
import { exportAsc } from '../src/ltspice/export';
import { boardSpec } from '../src/vero/spec';
import { sch } from '../src/schematic/build';
import { extract } from '../src/schematic/extract';
import { partPins, pumpPinMap } from '../src/schematic/library';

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

describe('charge pump, all 8 pins', () => {
  type Wiring = { vp: string; gnd: string; out: string; fb?: string; c1?: number; cosc?: number };
  /** An LT1054 drawn with all its pins, each pin on a named net ('0' is ground); C1 across pins 2 and 4; a load on the "VO" net. */
  const chip = (w: Wiring, load = 1e3) => {
    const b = sch().part('PUMP', 'U1', 0, 0, 0, undefined, { props: { model: 'LT1054', pins: 'all' } });
    const lbl = (x: number, y: number, net: string) => (net === '0' ? b.GND(x, y) : b.part('LABEL', undefined, x, y, 0, undefined, { props: { name: net } }));
    // Pins: 1 (−50,−30), 2 (−50,−10), 3 (−50,10), 4 (−50,30), 5 (50,30), 6 (50,10), 7 (50,−10), 8 (50,−30).
    lbl(50, -30, w.vp); lbl(-50, 10, w.gnd); lbl(50, 30, w.out); lbl(-50, -10, 'CP'); lbl(-50, 30, 'CM');
    if (w.fb) lbl(-50, -30, w.fb);
    if (w.c1) { b.C('C1', 200, 0, 0, w.c1); lbl(170, 0, 'CP'); lbl(230, 0, 'CM'); }
    if (w.cosc) { b.C('C2', 200, 100, 0, w.cosc); lbl(170, 100, 'OSC'); lbl(230, 100, '0'); lbl(50, -10, 'OSC'); }
    b.part('SUPPLY', 'V1', 300, 0, 0, 9, { props: { name: '9V' } }).wire([300, 0], [300, 0]);
    b.R('RL', 400, 0, 0, load); lbl(370, 0, 'VO'); lbl(430, 0, '0');
    b.IN(-200, 100).R('R1', -170, 100, 0, 1e3).wire([-140, 100], [-100, 100]).OUT(-100, 100).R('R2', -100, 130, 90, 1e3).GND(-100, 160);
    return b.build();
  };
  const v = (doc: ReturnType<typeof chip>, pin: string) => {
    const ex = extract(doc), op = dcOp(ex.netlist);
    expect(op.ok).toBe(true);
    return op.v(ex.pinNet.get(`U1:${pin}`)!);
  };
  // Output resistance with a 10 µF pump capacitor: the switches' 9.6 Ω plus 1 / (25 kHz × 10 µF) = 4 Ω.
  const R10 = 13.6;
  it('inverts its V+ about its GND pin, behind its switches and its pump capacitor', () => {
    expect(v(chip({ vp: '9V', gnd: '0', out: 'VO', c1: 10e-6 }, 1e6), '5')).toBeCloseTo(-9, 1);
    expect(v(chip({ vp: '9V', gnd: '0', out: 'VO', c1: 10e-6 }), '5')).toBeCloseTo(-9 * 1e3 / (1e3 + R10), 1);
  });
  it('sags more with a smaller pump capacitor, or a slower oscillator, and does nothing without one', () => {
    const at = (c1: number, cosc?: number) => v(chip({ vp: '9V', gnd: '0', out: 'VO', c1, cosc }), '5');
    expect(at(1e-6)).toBeCloseTo(-9 * 1e3 / (1e3 + 9.6 + 40), 1);
    // 150 pF more on OSC halves the frequency: 1 / (12.5 kHz × 10 µF) = 8 Ω.
    expect(at(10e-6, 150e-12)).toBeCloseTo(-9 * 1e3 / (1e3 + 9.6 + 8), 1);
    expect(Math.abs(v(chip({ vp: '9V', gnd: '0', out: 'VO' }), '5'))).toBeLessThan(0.1);
  });
  it('doubles with its GND pin on the input and its output pin grounded, the output on V+', () => {
    // The chip's own supply current (2.5 mA at 9 V: 3.6 kΩ) loads the doubled output too.
    const load = 1 / (1 / 1e3 + 2.5e-3 / 9);
    expect(v(chip({ vp: 'VO', gnd: '9V', out: '0', c1: 10e-6 }), '8')).toBeCloseTo(18 * load / (load + R10), 1);
  });
  it('shuts down with FB pulled to its GND pin', () => {
    expect(Math.abs(v(chip({ vp: '9V', gnd: '0', out: 'VO', c1: 10e-6, fb: '0' }), '5'))).toBeLessThan(0.1);
  });
  it('switches between the box and the package, its wires kept on V+, GND and OUT', () => {
    const doc = chip({ vp: '9V', gnd: '0', out: 'VO', c1: 10e-6 });
    const u = doc.parts.find(p => p.ref === 'U1')!;
    expect(partPins(u).map(q => q.label)).toEqual(['FB', 'CAP+', 'GND', 'CAP−', 'OUT', 'REF', 'OSC', 'V+']);
    expect(pumpPinMap(true)).toEqual({ in: '8', gnd: '3', out: '5' });
    expect(pumpPinMap(false)).toEqual({ 8: 'in', 3: 'gnd', 5: 'out' });
  });
  it('goes on the veroboard pin for pin, and is flagged for LTspice’s own LT1054', () => {
    const doc = chip({ vp: '9V', gnd: '0', out: 'VO', c1: 10e-6 }), ex = extract(doc);
    const s = boardSpec(doc), u = s.items.find(it => it.kind === 'PUMP')!;
    expect(u.shape).toBe('dip8');
    expect([1, 2, 3, 4, 5, 8].map(k => u.pins[k - 1].net)).toEqual(['1', '2', '3', '4', '5', '8'].map(k => ex.pinNet.get(`U1:${k}`)));
    expect(s.items.some(it => it.id === 'pump:U1')).toBe(false);
    expect(bomRows(doc).find(r => r.part === 'Charge pump')!.notes).toMatch(/pins as drawn/);
    expect(exportAsc(doc)).toContain('U1 (LT1054 charge pump) isn\'t exported');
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
