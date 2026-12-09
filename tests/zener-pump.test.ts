// Zener diodes, the 7660-type charge pumps (LTC1044, ICL7660S) and the other parts the PedalPCB Chauffeur
// needs (1N5819, 1N4007, 2N4401, 2N4403).
import { describe, expect, it } from 'vitest';
import { TAU } from '../src/core/units';
import { dcOp } from '../src/engine/dc';
import { DIODE_MODELS, PUMP_MODELS, pumpRout, zenerVz } from '../src/engine/models';
import { GND, OA, R, type Element, type Netlist } from '../src/engine/netlist';
import { BJT_MODELS, diodeIVm } from '../src/engine/semis';
import { toSpice } from '../src/engine/spice';
import { renderAudio } from '../src/engine/transient';
import { exportAsc } from '../src/ltspice/export';
import { sch } from '../src/schematic/build';
import { extract } from '../src/schematic/extract';
import { PARTS, partPins } from '../src/schematic/library';

const nl = (elements: Element[], output = 'out'): Netlist => ({ elements, input: 'in', output });
const V = (name: string, p: string, dc: number): Element => ({ type: 'V', name, p, n: GND, dc });
const D = (name: string, a: string, k: string, model: string): Element => ({ type: 'D', name, a, k, model });
const ZENERS = ['1N5221B', '1N5222B', '1N5231B', '1N5242B'];
const FS = 48000;

describe('zener diodes', () => {
  // onsemi 1N5221B–1N5267B datasheet: Vz at Izt = 20 mA; Zzk (max) at 0.25 mA; IR (max) at VR.
  const SHEET: Record<string, { vz: number; zzk: number; ir: number; vr: number }> = {
    '1N5221B': { vz: 2.4, zzk: 1200, ir: 100e-6, vr: 1 },
    '1N5222B': { vz: 2.5, zzk: 1250, ir: 100e-6, vr: 1 },
    '1N5231B': { vz: 5.1, zzk: 1600, ir: 5e-6, vr: 2 },
    '1N5242B': { vz: 12, zzk: 600, ir: 1e-6, vr: 9.1 },
  };
  it('break down at their rated voltage at 20 mA, inside the datasheet’s knee and leakage limits', () => {
    for (const k of ZENERS) {
      const m = DIODE_MODELS[k], s = SHEET[k];
      expect(m.bv, k).toBe(s.vz);
      expect(-diodeIVm(-s.vz, m).i, k).toBeCloseTo(20e-3, 4);
      expect(zenerVz(m, 20e-3), k).toBeCloseTo(s.vz, 4);
      // Dynamic resistance at 0.25 mA, and leakage at VR.
      const v = zenerVz(m, 0.25e-3), z = 1 / diodeIVm(-v, m).g;
      expect(z, k).toBeLessThan(s.zzk);
      expect(-diodeIVm(-s.vr, m).i, k).toBeLessThan(s.ir);
      // No current at 0 V, and an ordinary diode forward (VF ≤ 1.2 V at 200 mA).
      expect(diodeIVm(0, m).i, k).toBe(0);
      expect(diodeIVm(1.2, m).i, k).toBeGreaterThan(0.2);
    }
  });
  it('regulates: 9 V through 1 kΩ into a 5.1 V zener', () => {
    const op = dcOp(nl([V('V1', 'a', 9), R('R1', 'a', 'z', 1e3), D('D1', GND, 'z', '1N5231B')]));
    expect(op.ok).toBe(true);
    const vz = op.v('z'), iz = (9 - vz) / 1e3;
    expect(vz).toBeCloseTo(zenerVz(DIODE_MODELS['1N5231B'], iz), 6);
    expect(vz).toBeGreaterThan(4.8); expect(vz).toBeLessThan(5.1);
  });
  it('holds off below the knee: a 12 V zener on 9 V passes almost nothing', () => {
    const op = dcOp(nl([V('V1', 'a', 9), R('R1', 'a', 'z', 1e3), D('D1', GND, 'z', '1N5242B')]));
    expect(op.ok).toBe(true);
    expect(op.v('z')).toBeGreaterThan(8.99);
  });
  it('back to back in an op-amp’s feedback, clip a gain-of-22 stage softly, below Vz + a diode drop', () => {
    // The Chauffeur's clipping stage: 1 kΩ in, 22 kΩ ∥ two anti-series 1N5221Bs as feedback, on ±9 V.
    const net = nl([
      { type: 'V', name: 'VP', p: 'vp', n: GND, dc: 9 }, { type: 'V', name: 'VN', p: 'vn', n: GND, dc: -9 },
      R('R1', 'in', 'n', 1e3), R('R2', 'n', 'out', 22e3), D('D1', 'x', 'n', '1N5221B'), D('D2', 'x', 'out', '1N5221B'),
      { ...OA('U1', GND, 'n', 'out', 'JRC4558'), vp: 'vp', vn: 'vn' } as Element,
    ]);
    const amp = 1, y = renderAudio(net, Float64Array.from({ length: FS / 25 }, (_, t) => amp * Math.sin(TAU * 500 * t / FS)), { fs: FS, oversample: 4 });
    expect(y.unconverged).toBe(0);
    const out = y.out.get('out')!;
    let lo = Infinity, hi = -Infinity;
    for (let t = out.length / 2; t < out.length; t++) { lo = Math.min(lo, out[t]); hi = Math.max(hi, out[t]); }
    // Unclipped it would swing ±22 V; the zeners hold it near (their voltage at a few mA) + a forward drop.
    expect(hi).toBeGreaterThan(2); expect(hi).toBeLessThan(3.2);
    expect(lo).toBeLessThan(-2); expect(lo).toBeGreaterThan(-3.2);
    expect(hi + lo).toBeCloseTo(0, 1); // symmetric
  });
  it('are drawn with a zener bar, and export their breakdown to SPICE', () => {
    const z = { id: 'd', kind: 'D' as const, x: 0, y: 0, rot: 0 as const, props: { model: '1N5221B' } };
    const plain = { ...z, props: { model: '1N4148' } };
    expect(PARTS.D.draw(z).length).toBeGreaterThan(PARTS.D.draw(plain).length);
    expect(PARTS.D.valueText!(z)).toBe('1N5221B');
    const spice = toSpice(nl([V('V1', 'a', 9), R('R1', 'a', 'out', 1e3), D('D1', GND, 'out', '1N5221B')]));
    expect(spice).toMatch(/\.model 1N5221B\S* D\(.*BV=2\.4 IBV=20m NBV=9\.5/);
    const asc = exportAsc(sch().IN(0, 0).R('R1', 30, 0, 0, 1e3).OUT(60, 0)
      .part('D', 'D1', 90, 0, 0, undefined, { props: { model: '1N5221B' } }).GND(120, 0).build());
    expect(asc).toMatch(/SYMBOL zener /);
  });
});

describe('other Chauffeur parts', () => {
  it('has the 1N5819 Schottky and 1N4007 rectifier with their usual drops', () => {
    const vf = (k: string, i: number) => { const m = DIODE_MODELS[k]; return m.n * 0.025852 * Math.log(i / m.is + 1); };
    expect(vf('1N5819', 10e-3)).toBeGreaterThan(0.15); expect(vf('1N5819', 10e-3)).toBeLessThan(0.35);
    expect(vf('1N4007', 10e-3)).toBeGreaterThan(0.6); expect(vf('1N4007', 10e-3)).toBeLessThan(0.8);
  });
  it('has the 2N4401 and 2N4403', () => {
    expect(BJT_MODELS['2N4401']).toMatchObject({ pol: 'npn' });
    expect(BJT_MODELS['2N4403']).toMatchObject({ pol: 'pnp' });
  });
});

describe('7660-type charge pumps (LTC1044, ICL7660S)', () => {
  type Wiring = { model: string; vin?: number; boost?: 'vp' | 'gnd'; c1?: number; cosc?: number };
  /** The chip with all its pins: V+ on the supply, GND grounded, C1 across 2 and 4, a 1 kΩ load on OUT (5). */
  const chip = (w: Wiring, load = 1e3) => {
    const b = sch().part('PUMP', 'U1', 0, 0, 0, undefined, { props: { model: w.model, pins: 'all' } });
    const lbl = (x: number, y: number, net: string) => (net === '0' ? b.GND(x, y) : b.part('LABEL', undefined, x, y, 0, undefined, { props: { name: net } }));
    // Pins: 1 (−50,−30), 2 (−50,−10), 3 (−50,10), 4 (−50,30), 5 (50,30), 6 (50,10), 7 (50,−10), 8 (50,−30).
    lbl(50, -30, 'VP'); lbl(-50, 10, '0'); lbl(50, 30, 'VO'); lbl(-50, -10, 'CP'); lbl(-50, 30, 'CM');
    if (w.boost) lbl(-50, -30, w.boost === 'vp' ? 'VP' : '0');
    if (w.c1) { b.C('C1', 200, 0, 0, w.c1); lbl(170, 0, 'CP'); lbl(230, 0, 'CM'); }
    if (w.cosc) { b.C('C2', 200, 100, 0, w.cosc); lbl(170, 100, 'OSC'); lbl(230, 100, '0'); lbl(50, -10, 'OSC'); }
    b.part('SUPPLY', 'V1', 300, 0, 0, w.vin ?? 8, { props: { name: 'VP' } }).wire([300, 0], [300, 0]);
    b.R('RL', 400, 0, 0, load); lbl(370, 0, 'VO'); lbl(430, 0, '0');
    b.IN(-200, 100).R('R1', -170, 100, 0, 1e3).wire([-140, 100], [-100, 100]).OUT(-100, 100).R('R2', -100, 130, 90, 1e3).GND(-100, 160);
    return b.build();
  };
  const vOut = (w: Wiring) => {
    const ex = extract(chip(w)), op = dcOp(ex.netlist);
    expect(op.ok).toBe(true);
    return op.v(ex.pinNet.get('U1:5')!);
  };
  it('label pins 1 and 6 BOOST and LV', () => {
    for (const model of ['LTC1044', 'ICL7660S']) {
      const u = chip({ model, c1: 10e-6 }).parts.find(p => p.ref === 'U1')!;
      expect(partPins(u).map(q => q.label)).toEqual(['BOOST', 'CAP+', 'GND', 'CAP−', 'OUT', 'LV', 'OSC', 'V+']);
    }
  });
  it('match their datasheets’ output resistance with 10 µF', () => {
    // ICL7660S: 2 × 23 Ω + 1 / (5 kHz × 10 µF) = 66 Ω (its datasheet's worked example; 60 Ω typical).
    expect(pumpRout(PUMP_MODELS.ICL7660S, 10e-6).rout).toBeCloseTo(66, 6);
    // LTC1044: 60 Ω at 10 kHz, 100 Ω at 5 kHz (typical); the model sits between.
    const l = PUMP_MODELS.LTC1044;
    const at10k = l.rsw! + 2 / (10e3 * 10e-6);
    expect(at10k).toBeGreaterThan(55); expect(at10k).toBeLessThan(75);
    expect(pumpRout(l, 10e-6).rout).toBeGreaterThan(80); expect(pumpRout(l, 10e-6).rout).toBeLessThan(100);
  });
  it('invert their supply behind that resistance, less with BOOST on V+ (and nothing with BOOST grounded)', () => {
    for (const model of ['LTC1044', 'ICL7660S']) {
      const m = PUMP_MODELS[model];
      const plain = vOut({ model, c1: 10e-6 }), boosted = vOut({ model, c1: 10e-6, boost: 'vp' }), grounded = vOut({ model, c1: 10e-6, boost: 'gnd' });
      expect(plain, model).toBeCloseTo(-8 * 1e3 / (1e3 + pumpRout(m, 10e-6).rout), 2);
      expect(boosted, model).toBeCloseTo(-8 * 1e3 / (1e3 + pumpRout(m, 10e-6, 0, true).rout), 2);
      expect(boosted, model).toBeLessThan(plain);
      expect(grounded, model).toBeCloseTo(plain, 6);
    }
  });
  it('slow down with a capacitor on OSC', () => {
    // ICL7660S: 100 pF on OSC takes it from 10 kHz to about 1 kHz.
    expect(pumpRout(PUMP_MODELS.ICL7660S, 10e-6, 100e-12).f).toBeCloseTo(1e3, -2);
    expect(vOut({ model: 'ICL7660S', c1: 10e-6, cosc: 100e-12 })).toBeGreaterThan(vOut({ model: 'ICL7660S', c1: 10e-6 }));
  });
  it('point LTspice export at LTspice’s LTC1044 (it has no ICL7660S)', () => {
    expect(exportAsc(chip({ model: 'LTC1044', c1: 10e-6 }))).toContain("place LTspice's own LTC1044");
    expect(exportAsc(chip({ model: 'ICL7660S', c1: 10e-6 }))).toContain('LTspice has no ICL7660S');
  });
});
