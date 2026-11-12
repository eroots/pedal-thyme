import { describe, expect, it } from 'vitest';
import { bomCsv, bomRows, makeProject, parseProject, projectSpice, schematicSvg } from '../src/builder/files';
import { knobRows } from '../src/builder/frontpanel';
import { biasOf, simulate } from '../src/builder/sim';
import { TEMPLATES } from '../src/builder/templates';
import { extract } from '../src/schematic/extract';
import { TOPOS } from '../src/topologies';

const biasOrThrow = (ex: ReturnType<typeof extract>) => {
  const op = biasOf(ex);
  if (!op?.ok) throw new Error('DC bias did not converge');
  return op;
};
const ts = () => TEMPLATES.find(t => t.id === 'ts')!.build();

describe('templates', () => {
  for (const t of TEMPLATES.filter(x => x.id !== 'empty')) {
    it(`${t.id} passes the electrical rule check`, () => {
      expect(extract(t.build()).issues.map(i => i.message)).toEqual([]);
    });
  }
  it('the TS-style pedal has a mid hump and real gain', () => {
    const freqs = [50, 200, 720, 2000, 8000];
    const { out } = simulate(extract(ts()), [], freqs);
    const peak = Math.max(...out.mag);
    expect(peak).toBeGreaterThan(5); // after the volume pot at 7/10
    expect(out.mag[0]).toBeLessThan(peak - 6); // bass cut by Rg·Cg and the input/coupling caps
    // Turning the tone knob down cuts treble.
    const dark = ts();
    dark.parts = dark.parts.map(p => (p.id === 'VR2' ? { ...p, props: { ...p.props, turn: 0 } } : p));
    const d = simulate(extract(dark), [], freqs).out;
    expect(out.mag[4] - d.mag[4]).toBeGreaterThan(6);
    expect(Math.abs(out.mag[1] - d.mag[1])).toBeLessThan(1.5);
  });
  it('the RAT-style pedal has lots of gain', () => {
    const { out } = simulate(extract(TEMPLATES.find(t => t.id === 'rat')!.build()), [], [1000]);
    expect(out.mag[0]).toBeGreaterThan(20);
  });
  it('the LPB-1 booster biases near mid-supply and gains ~25 dB at the collector', () => {
    const ex = extract(TEMPLATES.find(t => t.id === 'lpb1')!.build());
    const { out, op } = simulate(ex, [], [100, 1000, 10000]);
    expect(op!.ok).toBe(true);
    const q = [...op!.devices.values()][0];
    expect(q.type === 'Q' && q.region).toBe('active');
    const vc = [...op!.devices.keys()][0];
    if (vc.type !== 'Q') throw new Error('expected Q1');
    expect(op!.v(vc.c)).toBeGreaterThan(3.5);
    expect(op!.v(vc.c)).toBeLessThan(5.5);
    const atC = simulate(ex, [{ ref: 'C', color: '', net: vc.c }], [1000]).probes[0].mag[0];
    expect(atC).toBeGreaterThan(22);
    expect(atC).toBeLessThan(29);
    expect(out.mag[1]).toBeLessThan(atC); // the volume pot at 7/10 (A taper) takes some away
  });
  it('the MOSFET booster holds its drain near mid-supply with ~19 dB at the drain', () => {
    const ex = extract(TEMPLATES.find(t => t.id === 'mosboost')!.build());
    const [el, q] = [...biasOrThrow(ex).devices][0];
    if (el.type !== 'M' || q.type !== 'M') throw new Error('expected a MOSFET');
    expect(q.region).toBe('saturation');
    const vd = biasOrThrow(ex).v(el.d);
    expect(vd).toBeGreaterThan(4);
    expect(vd).toBeLessThan(6);
    const atD = simulate(ex, [{ ref: 'D', color: '', net: el.d }], [1000]).probes[0].mag[0];
    expect(atD).toBeGreaterThan(16);
    expect(atD).toBeLessThan(22);
  });
  it('the Zendrive-style pedal biases its MOSFET clippers off and has plenty of gain', () => {
    const ex = extract(TEMPLATES.find(t => t.id === 'zendrive')!.build());
    const op = biasOrThrow(ex);
    const ms = [...op.devices.values()].filter(d => d.type === 'M');
    expect(ms).toHaveLength(2);
    for (const m of ms) if (m.type === 'M') { expect(m.region).toBe('cutoff'); expect(Math.abs(m.id)).toBeLessThan(1e-9); }
    const u2 = ex.netlist.elements.find(e => e.name === 'U2');
    if (u2?.type !== 'OA') throw new Error('expected U2');
    const r = simulate(ex, [{ ref: 'U2', color: '', net: u2.out }], [1000]);
    expect(r.probes[0].mag[0]).toBeGreaterThan(25); // gain stage, gain pot at half
    expect(r.out.mag[0]).toBeGreaterThan(8); // after tone and volume
  });
  it('the Fuzz Face-style pedal converges with both transistors conducting and has big gain', () => {
    const ex = extract(TEMPLATES.find(t => t.id === 'fuzz')!.build());
    const { out, op } = simulate(ex, [], [1000]);
    expect(op!.ok).toBe(true);
    const qs = [...op!.devices.values()];
    expect(qs).toHaveLength(2);
    for (const q of qs) if (q.type === 'Q') expect(q.ic).toBeGreaterThan(50e-6);
    expect(out.mag[0]).toBeGreaterThan(20);
  });
});

describe('projects', () => {
  it('round-trip through JSON', () => {
    const p = makeProject('My TS', ts(), { term: { src: { on: true, preset: 'single', R: 6e3, L: 2.5, C: 470e-12 }, load: { on: false, preset: 'pedal', R: 1e6, C: 0 } }, sweep: 'turn:VR1' });
    const back = parseProject(JSON.stringify(p));
    expect(back.name).toBe('My TS');
    expect(back.schematic).toEqual(p.schematic);
    expect(back.sim?.sweep).toBe('turn:VR1');
  });
  it('accept a bare schematic', () => {
    expect(parseProject(JSON.stringify(ts())).schematic.parts.length).toBe(ts().parts.length);
  });
  it('reject junk with a readable message', () => {
    expect(() => parseProject('nope')).toThrow(/not valid JSON/);
    expect(() => parseProject('{"a":1}')).toThrow(/doesn’t contain a pedal schematic/);
    expect(() => parseProject('{"version":1,"parts":[{"id":"x","kind":"TRANSISTOR","x":0,"y":0}],"wires":[]}')).toThrow(/Unrecognised part/);
  });
});

describe('exports', () => {
  it('parts list groups identical parts with natural ref order', () => {
    const rows = bomRows(ts());
    const r10k = rows.find(r => r.part === 'Resistor' && r.value === '10 kΩ')!;
    expect(r10k.refs).toEqual(['R2', 'R5', 'R6', 'R7']);
    expect(rows.find(r => r.part === 'Op-amp')!.qty).toBe(2);
    expect(rows.find(r => r.part === 'Diode')!.refs).toEqual(['D1', 'D2']);
    expect(rows.some(r => /Ground|label|jack|Probe/i.test(r.part))).toBe(false);
    const csv = bomCsv('My TS', ts());
    expect(csv.startsWith('﻿# My TS\nQty,References,Part,Value,Notes\n')).toBe(true);
  });
  it('lists a trimpot as a trimpot', () => {
    const doc = ts(), vr = doc.parts.find(p => p.kind === 'POT')!;
    const trimmed = { ...doc, parts: doc.parts.map(p => (p === vr ? { ...p, props: { ...p.props, trim: true } } : p)) };
    expect(bomRows(trimmed).find(r => r.refs.includes(vr.ref!))!.part).toBe('Trimpot');
  });
  it('SPICE export includes the supply, models and knob settings', () => {
    const text = projectSpice('My TS', ts(), null, 20, 20000);
    expect(text).toMatch(/^V\w+ 9V 0 DC 9$/m); // the 9 V rail
    expect(text).toContain('.subckt OPAMP_JRC4558');
    expect(text).toContain('.model 1N914');
    expect(text).toMatch(/\* Knobs: VR1 5\.0\/10, VR2 5\.0\/10, VR3 7\.0\/10/);
  });
  it('SVG export is standalone with embedded styles', () => {
    const { svg, width } = schematicSvg('Test', TOPOS[0].schematic({ R: 1e4, C: 1e-8 }, {}));
    expect(svg.startsWith('<svg xmlns="http://www.w3.org/2000/svg"')).toBe(true);
    expect(svg).toContain('<style>');
    expect(width).toBeGreaterThan(100);
  });
});

describe('front panel', () => {
  it('lays knobs out in rows as on a pedal', () => {
    expect([0, 1, 2, 3, 4, 5, 6, 7, 8, 9].map(knobRows)).toEqual([[], [1], [2], [3], [2, 2], [3, 2], [3, 3], [4, 3], [4, 4], [3, 3, 3]]);
  });
});
