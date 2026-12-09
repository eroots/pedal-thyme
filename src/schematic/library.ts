// Part library: pin positions, schematic symbols (in local coordinates), default label placement and
// the netlist elements each part becomes. Two-terminal parts have pins at (−30, 0) and (30, 0).
import { potFraction, type TaperKey } from '../core/pots';
import { clamp, fmtEng } from '../core/units';
import { DOUBLER_GAIN, OPAMP_MODELS, DIODE_MODELS, opAmpModel, pumpModel, pumpRout, transformerModel, type PumpModel } from '../engine/models';
import { BJT_MODELS, JFET_MODELS, MOS_MODELS, bjtKey, bjtModel } from '../engine/semis';
import { GND, type Element, type Node } from '../engine/netlist';
import type { Pt } from './geometry';
import type { PartKind, SchPart } from './types';

export interface PinSpec {
  name: string;
  at: Pt;
  /** Shown beside the pin (an IC's pin function). */
  label?: string;
  /** May be left unconnected (offset null, compensation, an LM386's gain pins). */
  optional?: boolean;
  /** One op-amp of a dual package: its pins may all be left unconnected (that op-amp is then unused). */
  group?: string;
}

export interface PartSpec {
  /** Human-readable name for palettes. */
  label: string;
  pins: PinSpec[];
  /** Pins that depend on the part's settings (an op-amp's 8-pin view); overrides `pins`. */
  pinsOf?(p: SchPart): PinSpec[];
  /** Symbol drawing in local coordinates (rot 0, not mirrored). */
  draw(p: SchPart): string;
  /** Local bounding box [x0, y0, x1, y1] of the symbol. */
  box: [number, number, number, number];
  /** Size-dependent bounding box (e.g. a net label sized to its name); overrides `box`. */
  boxOf?(p: SchPart): [number, number, number, number];
  /** Unit of `value`, if the part has one. */
  unit?: 'Ω' | 'F' | 'H' | 'V';
  /** Text shown under the ref (value, model…). */
  valueText?(p: SchPart): string;
  /** Local direction the labels should avoid (e.g. a pot's wiper side). */
  avoid?: Pt;
  /** Extra clearance between the symbol and its labels (e.g. a rheostat's arrow). */
  labelPad?: number;
  /**
   * Netlist elements; `n(pin)` gives the net of a pin, and `used(pin)` (when known) whether anything
   * else connects to it. `caps(a, b)` (when known) is the capacitance between two nets, for parts whose
   * behaviour depends on the capacitors around them (a charge pump's). Labels/jacks/ground return none.
   */
  elements(p: SchPart, n: (pin: string) => Node, used?: (pin: string) => boolean, caps?: (a: Node, b: Node) => number): Element[];
}

/* ---------- Drawing helpers ---------- */
const f = (x: number) => String(Math.round(x * 10) / 10);
export const line = (x1: number, y1: number, x2: number, y2: number, cls = '') =>
  `<line${cls ? ` class="${cls}"` : ''} x1="${f(x1)}" y1="${f(y1)}" x2="${f(x2)}" y2="${f(y2)}"/>`;
export const polyline = (pts: Pt[], cls = '') => `<polyline${cls ? ` class="${cls}"` : ''} points="${pts.map(p => p.map(f).join(',')).join(' ')}"/>`;
export const polygon = (pts: Pt[], cls = '') => `<polygon${cls ? ` class="${cls}"` : ''} points="${pts.map(p => p.map(f).join(',')).join(' ')}"/>`;
export function arrow(x1: number, y1: number, x2: number, y2: number): string {
  const len = Math.hypot(x2 - x1, y2 - y1), ux = (x2 - x1) / len, uy = (y2 - y1) / len;
  const bx = x2 - ux * 8, by = y2 - uy * 8;
  return line(x1, y1, bx, by) + polygon([[x2, y2], [bx - uy * 4, by + ux * 4], [bx + uy * 4, by - ux * 4]], 'head');
}
function zigzag(): string {
  const pts: Pt[] = [[-16, 0]];
  for (let i = 1; i < 6; i++) pts.push([-16 + 32 * i / 6, i % 2 ? 6 : -6]);
  pts.push([16, 0]);
  return line(-30, 0, -16, 0) + polyline(pts) + line(16, 0, 30, 0);
}
const TWO: PinSpec[] = [{ name: '1', at: [-30, 0] }, { name: '2', at: [30, 0] }];
/** A ganged pot or linked switch says which gang it's in ("gang A" on a pot's shaft, "linked A" for a switch's poles). */
const gangText = (p: SchPart): string => (p.props?.gang ? ` · ${p.kind === 'POT' || p.kind === 'RHEO' ? 'gang' : 'linked'} ${p.props.gang}` : '');
/** A part's pins: usually fixed by its kind, but an op-amp's depend on its view. */
export const partPins = (p: SchPart): PinSpec[] => PARTS[p.kind].pinsOf?.(p) ?? PARTS[p.kind].pins;

/* ---------- Op-amps: the triangle (one op-amp, supplies implied) or the 8-pin package ---------- */
export type OpAmpView = 'triangle' | 'dual' | 'single' | 'lm386';
/** How an op-amp part is drawn: the LM386 only has its package view; others have it when "all pins" is on. */
export function opAmpView(p: SchPart): OpAmpView {
  const m = opAmpModel(p.props?.model ?? 'ideal');
  if (m.pkg === 'lm386') return 'lm386';
  return p.props?.pins === 'all' ? m.pkg ?? 'dual' : 'triangle';
}
const OA_TRIANGLE: PinSpec[] = [{ name: '-', at: [-40, -20] }, { name: '+', at: [-40, 20] }, { name: 'out', at: [40, 0] }];
/** DIP-8 seen from above: pins 1–4 down the left side, 8–5 down the right. */
const DIP_AT: Pt[] = [[-50, -30], [-50, -10], [-50, 10], [-50, 30], [50, 30], [50, 10], [50, -10], [50, -30]];
const DIP_LABELS: Record<Exclude<OpAmpView, 'triangle'>, string[]> = {
  dual: ['OUTA', '−INA', '+INA', 'V−', '+INB', '−INB', 'OUTB', 'V+'],
  single: ['NULL', '−IN', '+IN', 'V−', 'NULL', 'OUT', 'V+', 'NC'],
  lm386: ['GAIN', '−IN', '+IN', 'GND', 'OUT', 'VS', 'BYP', 'GAIN'],
};
const DIP_OPTIONAL: Record<Exclude<OpAmpView, 'triangle'>, number[]> = { dual: [], single: [1, 5, 8], lm386: [1, 7, 8] };
const DUAL_GROUP: Record<number, string> = { 1: 'A', 2: 'A', 3: 'A', 5: 'B', 6: 'B', 7: 'B' };
function opAmpPins(p: SchPart): PinSpec[] {
  const view = opAmpView(p);
  if (view === 'triangle') return OA_TRIANGLE;
  const names = opAmpModel(p.props?.model ?? 'ideal').pinNames ?? DIP_LABELS[view];
  return DIP_AT.map((at, i) => ({
    name: String(i + 1), at, label: names[i],
    ...(DIP_OPTIONAL[view].includes(i + 1) ? { optional: true } : {}),
    ...(view === 'dual' && DUAL_GROUP[i + 1] ? { group: DUAL_GROUP[i + 1] } : {}),
  }));
}

/* ---------- Charge pumps: the box (V+, OUT, GND) or the 8-pin package ---------- */
export const pumpAllPins = (p: SchPart): boolean => p.props?.pins === 'all';
const PUMP_BOX: PinSpec[] = [{ name: 'in', at: [-40, 0], label: 'V+' }, { name: 'out', at: [40, 0], label: 'OUT' }, { name: 'gnd', at: [0, 30], label: 'GND' }];
const PUMP_LABELS: Record<PumpModel['family'], string[]> = {
  lt1054: ['FB', 'CAP+', 'GND', 'CAP−', 'OUT', 'REF', 'OSC', 'V+'],
  '7660': ['BOOST', 'CAP+', 'GND', 'CAP−', 'OUT', 'LV', 'OSC', 'V+'],
};
/** Pins 1 and 6 (LT1054: feedback/shutdown and the reference; 7660 type: boost and LV) and the oscillator pin may be left open. */
const PUMP_DIPS = Object.fromEntries(Object.entries(PUMP_LABELS).map(([fam, labels]) =>
  [fam, DIP_AT.map((at, i): PinSpec => ({ name: String(i + 1), at, label: labels[i], ...([1, 6, 7].includes(i + 1) ? { optional: true } : {}) }))])) as Record<PumpModel['family'], PinSpec[]>;
const pumpDip = (p: SchPart): PinSpec[] => PUMP_DIPS[pumpModel(p.props?.model ?? 'LT1054').family];
/** A charge pump's pins between its box and its package: V+ is 8, ground 3, the output 5. */
export function pumpPinMap(toAll: boolean): Record<string, string> {
  const m: Record<string, string> = { in: '8', gnd: '3', out: '5' };
  return toAll ? m : Object.fromEntries(Object.entries(m).map(([a, b]) => [b, a]));
}

/**
 * How an op-amp's pins carry over when its view changes: the triangle's inputs and output become the
 * package's (op-amp A in a dual), and back. Between packages, pins keep their numbers (as when another
 * chip goes into the same socket).
 */
export function opAmpPinMap(from: OpAmpView, to: OpAmpView): Record<string, string> {
  const OUT: Record<Exclude<OpAmpView, 'triangle'>, string> = { dual: '1', single: '6', lm386: '5' };
  if (from === 'triangle' && to === 'triangle') return { '+': '+', '-': '-', out: 'out' };
  if (from === 'triangle') return { '+': '3', '-': '2', out: OUT[to as Exclude<OpAmpView, 'triangle'>] };
  if (to === 'triangle') return { '3': '+', '2': '-', [OUT[from]]: 'out' };
  return Object.fromEntries(DIP_AT.map((_, i) => [String(i + 1), String(i + 1)]));
}

/**
 * Input bias current into an op-amp's inputs: a constant current per input (a 1 mV reference driving a
 * transconductance, so the AC response is unaffected and the DC operating point includes it).
 */
function biasCurrent(name: string, ib: number, inputs: Node[]): Element[] {
  if (!ib) return [];
  const ref = `#ib:${name}`, VREF = 1e-3;
  return [{ type: 'V', name: `${name}#ibref`, p: ref, n: GND, dc: VREF },
    ...inputs.map((inp, i): Element => ({ type: 'G', name: `${name}#ib${i}`, p: inp, n: GND, cp: ref, cn: GND, gm: ib / VREF }))];
}

/**
 * LM386 macromodel. Its input followers (each input has 50 kΩ to ground) drive the two ends of the
 * emitter network: 150 Ω, then 1.35 kΩ from pin 8 to pin 1, with the 15 kΩ feedback resistor from the
 * output to pin 1. The output moves until both input transistors carry the same current (sensed here
 * through 10 Ω), which makes the gain 2 · 15k / (150 + 1.35k ∥ whatever is across pins 1 and 8): 20 with
 * them open, 200 with a capacitor. A current of (supply / 2) / 15 kΩ drawn from pin 1 sets the output
 * at half the supply; 2 kΩ across the supply pins stands for the chip's quiescent current.
 */
function lm386(name: string, n: (pin: string) => Node, ib: number): Element[] {
  const P = (i: number) => n(String(i)), gnd = P(4), x = (s: string) => `${name}#${s}`;
  const RS = 10, K = 15e3 / RS;
  const E = (id: string, p: Node, cp: Node, cn: Node, gain: number): Element => ({ type: 'E', name: x(id), p, n: gnd, cp, cn, gain });
  const R = (id: string, a: Node, b: Node, value: number): Element => ({ type: 'R', name: x(id), a, b, value });
  return [
    R('rinp', P(3), gnd, 50e3), R('rinn', P(2), gnd, 50e3),
    E('fp', x('a1'), P(3), gnd, 1), R('sp', x('a1'), P(1), RS),
    E('fn', x('a2'), P(2), gnd, 1), R('sn', x('a2'), x('e2'), RS), R('r150', x('e2'), P(8), 150),
    R('r1k35', P(8), P(1), 1.35e3), R('rf', P(5), P(1), 15e3),
    E('ip', x('d1'), x('a1'), P(1), K), E('in', x('d2'), x('a2'), x('e2'), K),
    { type: 'G', name: x('bias'), p: P(1), n: gnd, cp: P(6), cn: gnd, gm: 1 / 30e3 },
    R('iq', P(6), gnd, 2e3),
    { type: 'OA', name, inP: x('d1'), inN: x('d2'), out: P(5), model: 'LM386', vp: P(6), vn: gnd },
    ...biasCurrent(name, ib, [P(3), P(2)]),
  ];
}

/**
 * Charge pump: a source behind the chip's output resistance (−V+ for an inverter, about 2 × V+ for a
 * doubler) that draws its output current from V+ (twice it for a doubler), plus its quiescent current.
 */
function chargePump(name: string, n: (pin: string) => Node, model: string, doubler: boolean): Element[] {
  const m = pumpModel(model), inp = n('in'), gnd = n('gnd'), out = n('out'), x = `${name}#src`, rout = doubler ? 2 * m.rout : m.rout;
  return [
    doubler ? { type: 'E', name: `${name}#e`, p: x, n: gnd, cp: inp, cn: gnd, gain: DOUBLER_GAIN }
      : { type: 'E', name: `${name}#e`, p: x, n: gnd, cp: gnd, cn: inp, gain: 1 },
    { type: 'R', name: `${name}#rout`, a: x, b: out, value: rout },
    // Output current, drawn from V+: into the source for an inverter (its output sinks the load's current), out of it for a doubler.
    doubler ? { type: 'G', name: `${name}#iin`, p: inp, n: gnd, cp: x, cn: out, gm: 2 / rout }
      : { type: 'G', name: `${name}#iin`, p: inp, n: gnd, cp: out, cn: x, gm: 1 / rout },
    { type: 'R', name: `${name}#iq`, a: inp, b: gnd, value: 9 / m.iq },
  ];
}

/**
 * Charge pump, all 8 pins: the chip's switching action, averaged. Its pump capacitor (C1, pins 2 to 4)
 * is charged to V+ − GND, then put across GND − OUT, so it holds OUT at GND − (V+ − GND) behind its
 * switches and the pump capacitor (see `pumpRout`); the current that takes is drawn from V+ and put
 * into GND (twice it, with the output's). Relative to its own pins, so it works however they're wired:
 * pin 3 on the input and 5 grounded makes a doubler at pin 8. LT1054: pulling FB to GND shuts it down,
 * and a divider on FB (regulation) isn't modelled: it runs unregulated. 7660 type: BOOST on V+ speeds the
 * oscillator up; LV only matters at low supplies. A diode pump driven from CAP+ (an external doubler)
 * isn't simulated: CAP+ only averages to between V+ and GND here.
 */
function chargePumpChip(name: string, n: (pin: string) => Node, model: string, used: (pin: string) => boolean, caps: (a: Node, b: Node) => number): Element[] {
  const m = pumpModel(model), P = (k: number) => n(String(k)), x = (s: string) => `${name}#${s}`;
  const vp = P(8), gnd = P(3), out = P(5), lt = m.family === 'lt1054', off = lt && P(1) === gnd;
  const BLEED = 10e6;
  const els: Element[] = [
    // The pins the switches drive have a DC level even while open: CAP+ between V+ and GND, CAP− between GND and OUT.
    { type: 'R', name: x('b2p'), a: P(2), b: vp, value: BLEED }, { type: 'R', name: x('b2g'), a: P(2), b: gnd, value: BLEED },
    { type: 'R', name: x('b4g'), a: P(4), b: gnd, value: BLEED }, { type: 'R', name: x('b4o'), a: P(4), b: out, value: BLEED },
    { type: 'R', name: x('b5'), a: out, b: gnd, value: BLEED },
    { type: 'R', name: x('iq'), a: vp, b: gnd, value: 9 / (off ? 100e-6 : m.iq) },
  ];
  const boosted = !lt && P(1) === vp;
  if (used('1') && !off && !boosted) els.push({ type: 'R', name: x('b1'), a: P(1), b: gnd, value: BLEED });
  if (used('7')) els.push({ type: 'R', name: x('b7'), a: P(7), b: gnd, value: BLEED });
  if (used('6') && !off) {
    if (lt) els.push({ type: 'V', name: x('vref'), p: x('ref'), n: gnd, dc: m.vref ?? 2.5 }, { type: 'R', name: x('rref'), a: x('ref'), b: P(6), value: 100 });
    else els.push({ type: 'R', name: x('b6'), a: P(6), b: gnd, value: BLEED });
  }
  if (off) return els;
  // Capacitance on OSC: to ground (and to the chip's GND pin, if that's elsewhere), or to V+ (the ICL7660S datasheet's way).
  const cosc = caps(P(7), gnd) + (gnd === GND ? 0 : caps(P(7), GND)) + (lt ? 0 : caps(P(7), vp));
  const { rout } = pumpRout(m, caps(P(2), P(4)), cosc, boosted);
  const src = x('src');
  return [...els,
    { type: 'E', name: x('e'), p: src, n: gnd, cp: gnd, cn: vp, gain: 1, floating: true },
    { type: 'R', name: x('rout'), a: src, b: out, value: rout },
    { type: 'G', name: x('iin'), p: vp, n: gnd, cp: out, cn: src, gm: 1 / rout },
  ];
}

/**
 * Transformer: an ideal one (every winding's voltage in proportion to its turns) with the primary's
 * inductance across it and each winding's DC resistance in series. The core is a node whose voltage is
 * the full primary's: each winding is a source of (its turns ÷ the primary's) × that voltage, and puts
 * that many times its current back into the core, where the primary inductance takes what's left (the
 * magnetising current). Centre-tapped windings are two halves.
 */
function transformer(name: string, n: (pin: string) => Node, model: string): Element[] {
  const m = transformerModel(model), core = `${name}#core`;
  const halves: [string, string, number, number][] = [
    ['1', '2', 0.5, m.rp / 2], ['2', '3', 0.5, m.rp / 2],
    ['4', '5', 0.5 * m.ratio, m.rs / 2], ['5', '6', 0.5 * m.ratio, m.rs / 2],
  ];
  return [
    { type: 'L', name: `${name}#lp`, a: core, b: GND, value: m.lp },
    ...halves.flatMap(([a, b, turns, r], i): Element[] => {
      const mid = `${name}#w${i}`;
      return [
        { type: 'E', name: `${name}#e${i}`, p: n(a), n: mid, cp: core, cn: GND, gain: turns, floating: true },
        { type: 'R', name: `${name}#r${i}`, a: mid, b: n(b), value: r },
        { type: 'G', name: `${name}#g${i}`, p: GND, n: core, cp: mid, cn: n(b), gm: turns / r },
      ];
    }),
  ];
}
/** Transformer coils: four bumps down x, toward the core (+1: bulging right). */
const coil = (x: number, dir: 1 | -1) => `<path fill="none" d="M ${x} -20${` a5 5 0 0 ${dir > 0 ? 1 : 0} 0 10`.repeat(4)}"/>`;

/**
 * A BJT: its model (with this part's own gain, if set) and, for germanium types, its leakage: a constant
 * collector–base current Icbo = Iceo ÷ (gain + 1) (into the base and out of the collector of a PNP),
 * driven like an op-amp's bias current. With the base open the transistor amplifies it to Iceo.
 */
function bjt(p: SchPart, n: (pin: string) => Node, dflt: string): Element[] {
  const name = p.ref || p.id, base = p.props?.model ?? dflt, m = bjtModel(base);
  const gain = m.gain ? p.props?.hfe : undefined, key = bjtKey(base, gain);
  const els: Element[] = [{ type: 'Q', name, c: n('c'), b: n('b'), e: n('e'), model: key }];
  const iceo = m.leak ? p.props?.leak ?? m.leak.typ : 0;
  if (iceo > 0) {
    // Its gain as measured (BJT_MODELS' bf for these types) is what multiplies the leakage up to Iceo.
    const ref = `#leak:${name}`, VREF = 1e-3, icbo = iceo / ((gain ?? BJT_MODELS[base].bf) + 1), pnp = m.pol === 'pnp';
    els.push({ type: 'V', name: `${name}#leakref`, p: ref, n: GND, dc: VREF },
      { type: 'G', name: `${name}#leak`, p: pnp ? n('b') : n('c'), n: pnp ? n('c') : n('b'), cp: ref, cn: GND, gm: icbo / VREF });
  }
  return els;
}

/** Net label line length: room for the name (≈ 6.5 units per character) plus margins. */
export const labelLen = (p: SchPart): number => Math.max(20, Math.ceil(((p.props?.name || 'NET').length * 6.5 + 10) / 10) * 10);
/** Symbol bounding box for a specific part instance. */
export const boxOf = (p: SchPart): [number, number, number, number] => PARTS[p.kind].boxOf?.(p) ?? PARTS[p.kind].box;
const wiperFrac = (p: SchPart) => clamp(potFraction(p.props?.turn ?? 0.5, p.props?.taper ?? 'B', p.props?.reverse), 1e-4, 1 - 1e-4);
const two = (p: SchPart) => p.value ?? 0;

/* Transistors: control pin at (−30, 0); collector/drain at (10, −30), emitter/source at (10, 30). */
const Q_PINS: PinSpec[] = [{ name: 'c', at: [10, -30] }, { name: 'b', at: [-30, 0] }, { name: 'e', at: [10, 30] }];
const J_PINS: PinSpec[] = [{ name: 'd', at: [10, -30] }, { name: 'g', at: [-30, 0] }, { name: 's', at: [10, 30] }];
const body = '<circle class="qbody" cx="2" cy="0" r="19"/>';
function bjtDraw(pnp: boolean): string {
  return body + line(-30, 0, -8, 0) + line(-8, -12, -8, 12, 'plate')
    + line(-8, -6, 10, -18) + line(10, -18, 10, -30)
    + (pnp ? arrow(4, 14, -6, 7.5) + line(4, 14, 10, 18) : line(-8, 6, 0, 11.3) + arrow(0, 11.3, 10, 18))
    + line(10, 18, 10, 30);
}
function jfetDraw(p: boolean): string {
  return body + line(-8, -14, -8, 14, 'plate')
    + line(-8, -10, 10, -10) + line(10, -10, 10, -30)
    + line(-8, 10, 10, 10) + line(10, 10, 10, 30)
    + (p ? arrow(-8, 0, -22, 0) + line(-22, 0, -30, 0) : arrow(-30, 0, -9, 0));
}
/** Enhancement MOSFET: insulated gate plate, broken channel, body arrow tied to the source. */
function mosDraw(p: boolean): string {
  return body + line(-30, 0, -12, 0) + line(-12, -12, -12, 12)
    + line(-6, -14, -6, -7, 'plate') + line(-6, -3, -6, 3, 'plate') + line(-6, 7, -6, 14, 'plate')
    + line(-6, -10, 10, -10) + line(10, -10, 10, -30)
    + line(-6, 10, 10, 10) + line(10, 10, 10, 30)
    + (p ? arrow(-6, 0, 9, 0) : arrow(10, 0, -5, 0)) + line(10, 0, 10, 10);
}
const modelName = (models: Record<string, { label: string }>, p: SchPart, dflt: string) =>
  (models[p.props?.model ?? dflt] ? (p.props?.model ?? dflt) : (p.props?.model ?? ''));

/* ---------- Library ---------- */
export const PARTS: Record<PartKind, PartSpec> = {
  R: {
    label: 'Resistor', pins: TWO, box: [-30, -7, 30, 7], unit: 'Ω',
    draw: () => zigzag(),
    valueText: p => fmtEng(p.value, 'Ω'),
    elements: (p, n) => [{ type: 'R', name: p.ref || p.id, a: n('1'), b: n('2'), value: two(p) }],
  },
  C: {
    label: 'Capacitor', pins: TWO, box: [-30, -11, 30, 11], unit: 'F',
    // Polarised: the − plate curved, and + by pin 1.
    draw: p => (p.props?.polar
      ? line(-30, 0, -3.5, 0) + line(-3.5, -11, -3.5, 11, 'plate') + '<path class="plate" fill="none" d="M 7.5 -11 Q 2 0 7.5 11"/>' + line(4.4, 0, 30, 0)
        + line(-20, -6, -14, -6) + line(-17, -9, -17, -3)
      : line(-30, 0, -3.5, 0) + line(3.5, 0, 30, 0) + line(-3.5, -11, -3.5, 11, 'plate') + line(3.5, -11, 3.5, 11, 'plate')),
    valueText: p => (p.value === 0 ? 'omit' : fmtEng(p.value, 'F')),
    elements: (p, n) => [{ type: 'C', name: p.ref || p.id, a: n('1'), b: n('2'), value: two(p) }],
  },
  L: {
    label: 'Inductor', pins: TWO, box: [-30, -6, 30, 2], unit: 'H',
    draw: () => line(-30, 0, -20, 0) + `<path d="M -20 0 a5 5 0 0 1 10 0 a5 5 0 0 1 10 0 a5 5 0 0 1 10 0 a5 5 0 0 1 10 0"/>` + line(20, 0, 30, 0),
    valueText: p => fmtEng(p.value, 'H'),
    elements: (p, n) => [{ type: 'L', name: p.ref || p.id, a: n('1'), b: n('2'), value: two(p) }],
  },
  POT: {
    label: 'Potentiometer', box: [-30, -30, 30, 7], unit: 'Ω', avoid: [0, -1],
    pins: [{ name: '1', at: [-30, 0] }, { name: '3', at: [30, 0] }, { name: 'w', at: [0, -30] }],
    draw: p => zigzag() + arrow(0, -30, -16 + 32 * wiperFrac(p), -8),
    valueText: p => `${fmtEng(p.value, 'Ω')} ${p.props?.taper ?? 'B'}${p.props?.reverse ? ' rev' : ''}${gangText(p)}`,
    elements: (p, n) => [{
      type: 'POT', name: p.ref || p.id, a: n('1'), w: n('w'), b: n('3'), value: two(p),
      taper: (p.props?.taper ?? 'B') as TaperKey, rot: p.props?.turn ?? 0.5, ...(p.props?.reverse ? { reverse: true } : {}),
    }],
  },
  RHEO: {
    label: 'Variable resistor', pins: TWO, box: [-30, -15, 30, 15], unit: 'Ω', labelPad: 9,
    draw: () => zigzag() + arrow(-13, 15, 13, -15),
    valueText: p => `${fmtEng(p.value, 'Ω')} ${p.props?.taper ?? 'B'}${p.props?.reverse ? ' rev' : ''}${gangText(p)}`,
    elements: (p, n) => [{
      type: 'RHEO', name: p.ref || p.id, a: n('1'), b: n('2'), value: two(p),
      taper: (p.props?.taper ?? 'B') as TaperKey, rot: p.props?.turn ?? 0.5, ...(p.props?.reverse ? { reverse: true } : {}),
    }],
  },
  D: {
    label: 'Diode', box: [-30, -8, 30, 8],
    pins: [{ name: 'a', at: [-30, 0] }, { name: 'k', at: [30, 0] }],
    // A zener's cathode bar has bent ends.
    draw: p => line(-30, 0, -8, 0) + polygon([[-8, -8], [-8, 8], [8, 0]], 'diode') + line(8, -8, 8, 8) + line(8, 0, 30, 0)
      + (DIODE_MODELS[p.props?.model ?? '']?.bv ? line(8, -8, 4, -11) + line(8, 8, 12, 11) : ''),
    valueText: p => DIODE_MODELS[p.props?.model ?? '']?.label.split(' ')[0] ?? (p.props?.model ?? ''),
    elements: (p, n) => [{ type: 'D', name: p.ref || p.id, a: n('a'), k: n('k'), model: p.props?.model ?? '1N4148' }],
  },
  LED: {
    label: 'LED', box: [-30, -16, 30, 8],
    pins: [{ name: 'a', at: [-30, 0] }, { name: 'k', at: [30, 0] }],
    draw: () => line(-30, 0, -8, 0) + polygon([[-8, -8], [-8, 8], [8, 0]], 'diode') + line(8, -8, 8, 8) + line(8, 0, 30, 0)
      + arrow(0, -9, 8, -17) + arrow(5, -6, 13, -14),
    valueText: () => 'LED',
    elements: (p, n) => [{ type: 'D', name: p.ref || p.id, a: n('a'), k: n('k'), model: p.props?.model ?? 'LED_RED' }],
  },
  NPN: {
    label: 'NPN transistor', pins: Q_PINS, box: [-30, -30, 21, 30], avoid: [1, 0], labelPad: 9,
    draw: () => bjtDraw(false),
    valueText: p => modelName(BJT_MODELS, p, '2N3904'),
    elements: (p, n) => bjt(p, n, '2N3904'),
  },
  PNP: {
    label: 'PNP transistor', pins: Q_PINS, box: [-30, -30, 21, 30], avoid: [1, 0], labelPad: 9,
    draw: () => bjtDraw(true),
    valueText: p => modelName(BJT_MODELS, p, '2N3906'),
    elements: (p, n) => bjt(p, n, '2N3906'),
  },
  NJF: {
    label: 'N-channel JFET', pins: J_PINS, box: [-30, -30, 21, 30], avoid: [1, 0], labelPad: 9,
    draw: () => jfetDraw(false),
    valueText: p => modelName(JFET_MODELS, p, 'J201'),
    elements: (p, n) => [{ type: 'J', name: p.ref || p.id, d: n('d'), g: n('g'), s: n('s'), model: p.props?.model ?? 'J201' }],
  },
  PJF: {
    label: 'P-channel JFET', pins: J_PINS, box: [-30, -30, 21, 30], avoid: [1, 0], labelPad: 9,
    draw: () => jfetDraw(true),
    valueText: p => modelName(JFET_MODELS, p, '2N5460'),
    elements: (p, n) => [{ type: 'J', name: p.ref || p.id, d: n('d'), g: n('g'), s: n('s'), model: p.props?.model ?? '2N5460' }],
  },
  NMOS: {
    label: 'N-channel MOSFET', pins: J_PINS, box: [-30, -30, 21, 30], avoid: [1, 0], labelPad: 9,
    draw: () => mosDraw(false),
    valueText: p => modelName(MOS_MODELS, p, '2N7000'),
    elements: (p, n) => [{ type: 'M', name: p.ref || p.id, d: n('d'), g: n('g'), s: n('s'), model: p.props?.model ?? '2N7000' }],
  },
  PMOS: {
    label: 'P-channel MOSFET', pins: J_PINS, box: [-30, -30, 21, 30], avoid: [1, 0], labelPad: 9,
    draw: () => mosDraw(true),
    valueText: p => modelName(MOS_MODELS, p, 'BS250'),
    elements: (p, n) => [{ type: 'M', name: p.ref || p.id, d: n('d'), g: n('g'), s: n('s'), model: p.props?.model ?? 'BS250' }],
  },
  SW: {
    label: 'Switch (on-off, SPST)', pins: TWO, box: [-30, -12, 30, 3],
    draw: p => line(-30, 0, -12, 0) + line(12, 0, 30, 0) + `<circle class="contact" cx="-12" cy="0" r="2"/><circle class="contact" cx="12" cy="0" r="2"/>`
      + (p.props?.closed ? line(-12, 0, 12, -2) : line(-12, 0, 10, -11)),
    valueText: p => (p.props?.closed ? 'closed' : 'open') + gangText(p),
    elements: (p, n) => [{ type: 'SW', name: p.ref || p.id, a: n('1'), b: n('2'), closed: !!p.props?.closed }],
  },
  SPDT: {
    label: 'Switch (on-on, SPDT)', box: [-30, -22, 30, 22],
    pins: [{ name: 'c', at: [-30, 0] }, { name: 'a', at: [30, -20] }, { name: 'b', at: [30, 20] }],
    draw: p => line(-30, 0, -12, 0) + line(12, -20, 30, -20) + line(12, 20, 30, 20)
      + `<circle class="contact" cx="-12" cy="0" r="2"/><circle class="contact" cx="12" cy="-20" r="2"/><circle class="contact" cx="12" cy="20" r="2"/>`
      + (p.props?.pos === 'b' ? line(-12, 0, 11, 17) : line(-12, 0, 11, -17)),
    valueText: p => `to ${p.props?.pos ?? 'a'}${gangText(p)}`,
    elements: (p, n) => [{ type: 'SPDT', name: p.ref || p.id, com: n('c'), a: n('a'), b: n('b'), pos: p.props?.pos === 'b' ? 'b' : 'a' }],
  },
  ONOFFON: {
    // SPDT with a centre-off position: common to A, to nothing, or to B.
    label: 'Switch (on-off-on)', box: [-30, -22, 30, 22],
    pins: [{ name: 'c', at: [-30, 0] }, { name: 'a', at: [30, -20] }, { name: 'b', at: [30, 20] }],
    draw: p => line(-30, 0, -12, 0) + line(12, -20, 30, -20) + line(12, 20, 30, 20)
      + `<circle class="contact" cx="-12" cy="0" r="2"/><circle class="contact" cx="12" cy="-20" r="2"/><circle class="contact" cx="12" cy="20" r="2"/>`
      + (p.props?.pos === 'b' ? line(-12, 0, 11, 17) : p.props?.pos === 'a' ? line(-12, 0, 11, -17) : line(-12, 0, 9, 0)),
    valueText: p => (p.props?.pos === 'a' || p.props?.pos === 'b' ? `to ${p.props.pos}` : 'off') + gangText(p),
    elements: (p, n) => (p.props?.pos === 'a' || p.props?.pos === 'b'
      ? [{ type: 'SPDT', name: p.ref || p.id, com: n('c'), a: n('a'), b: n('b'), pos: p.props.pos }]
      : []),
  },
  OA: {
    // Triangle 60 × 56 between the pins, with short leads out to them (supplies implied); or, with all
    // pins shown, an 8-pin package 60 × 80 with leads out to pins on a 20-unit pitch. The renderer
    // adds the pin numbers and names, upright.
    label: 'Op-amp', box: [-40, -28, 40, 28], avoid: [0, 1],
    boxOf: p => (opAmpView(p) === 'triangle' ? [-40, -28, 40, 28] : [-50, -40, 50, 40]),
    pins: OA_TRIANGLE,
    pinsOf: opAmpPins,
    draw: p => (opAmpView(p) === 'triangle'
      ? line(-40, -20, -30, -20) + line(-40, 20, -30, 20) + polygon([[-30, -28], [-30, 28], [30, 0]]) + line(30, 0, 40, 0)
      : DIP_AT.map(([x, y]) => line(x, y, x < 0 ? -30 : 30, y)).join('') + polygon([[-30, -40], [30, -40], [30, 40], [-30, 40]])
        + '<path class="notch" d="M -7 -40 A 7 7 0 0 0 7 -40"/>'),
    valueText: p => (p.props?.model && p.props.model !== 'ideal' ? p.props.model : ''),
    elements: (p, n, used) => {
      const name = p.ref || p.id, model = p.props?.model ?? 'ideal', view = opAmpView(p);
      const ib = p.props?.ib ?? opAmpModel(model).ib;
      if (view === 'lm386') return lm386(name, n, ib);
      if (view === 'triangle') return [{ type: 'OA', name, inP: n('+'), inN: n('-'), out: n('out'), model }, ...biasCurrent(name, ib, [n('+'), n('-')])];
      if (view === 'single') return [{ type: 'OA', name, inP: n('3'), inN: n('2'), out: n('6'), model, vp: n('7'), vn: n('4') }, ...biasCurrent(name, ib, [n('3'), n('2')])];
      // Dual: op-amps A and B (named U1A, U1B), each left out when none of its pins are connected.
      return ([['A', '3', '2', '1'], ['B', '5', '6', '7']] as const).flatMap(([s, inP, inN, out]): Element[] =>
        (used && ![inP, inN, out].some(used) ? []
          : [{ type: 'OA', name: name + s, inP: n(inP), inN: n(inN), out: n(out), model, vp: n('8'), vn: n('4') }, ...biasCurrent(name + s, ib, [n(inP), n(inN)])]));
    },
  },
  BUF: {
    label: 'Unity buffer', box: [-20, -11, 20, 11],
    pins: [{ name: 'in', at: [-20, 0] }, { name: 'out', at: [20, 0] }],
    draw: () => line(-20, 0, -11, 0) + polygon([[-11, -11], [-11, 11], [11, 0]]) + line(11, 0, 20, 0),
    valueText: () => '×1',
    elements: (p, n) => [{ type: 'E', name: p.ref || p.id, p: n('out'), n: GND, cp: n('in'), cn: GND, gain: 1 }],
  },
  PUMP: {
    // A box with V+ in, the output, and ground below (the renderer names the pins inside it), or the 8-pin package.
    label: 'Charge pump', box: [-40, -15, 40, 30], avoid: [0, 1], labelPad: 6,
    pins: PUMP_BOX,
    pinsOf: p => (pumpAllPins(p) ? pumpDip(p) : PUMP_BOX),
    boxOf: p => (pumpAllPins(p) ? [-50, -40, 50, 40] : [-40, -15, 40, 30]),
    draw: p => (pumpAllPins(p)
      ? DIP_AT.map(([x, y]) => line(x, y, x < 0 ? -30 : 30, y)).join('') + polygon([[-30, -40], [30, -40], [30, 40], [-30, 40]])
        + '<path class="notch" d="M -7 -40 A 7 7 0 0 0 7 -40"/>'
      : line(-40, 0, -25, 0) + line(25, 0, 40, 0) + line(0, 15, 0, 30) + polygon([[-25, -15], [25, -15], [25, 15], [-25, 15]])),
    valueText: p => (pumpAllPins(p) ? p.props?.model ?? 'LT1054' : `${p.props?.model ?? 'LT1054'} ${p.props?.doubler ? '2×V' : '−V'}`),
    elements: (p, n, used, caps) => (pumpAllPins(p)
      ? chargePumpChip(p.ref || p.id, n, p.props?.model ?? 'LT1054', used ?? (() => true), caps ?? (() => 0))
      : chargePump(p.ref || p.id, n, p.props?.model ?? 'LT1054', !!p.props?.doubler)),
  },
  XFMR: {
    // Primary 1 (dot) – 2 (centre tap) – 3 on the left, secondary 4 (dot) – 5 – 6 on the right, the core between.
    label: 'Transformer', box: [-30, -24, 30, 24], labelPad: 14,
    pins: [
      { name: '1', at: [-30, -20] }, { name: '2', at: [-30, 0], optional: true }, { name: '3', at: [-30, 20] },
      { name: '4', at: [30, -20] }, { name: '5', at: [30, 0], optional: true }, { name: '6', at: [30, 20] },
    ],
    draw: () => line(-30, -20, -10, -20) + line(-30, 0, -10, 0) + line(-30, 20, -10, 20) + coil(-10, 1)
      + line(30, -20, 10, -20) + line(30, 0, 10, 0) + line(30, 20, 10, 20) + coil(10, -1)
      + line(-2, -22, -2, 22) + line(2, -22, 2, 22)
      + '<circle class="dot" cx="-16" cy="-17" r="1.8"/><circle class="dot" cx="16" cy="-17" r="1.8"/>',
    valueText: p => p.props?.model ?? 'TY-141P',
    elements: (p, n) => transformer(p.ref || p.id, n, p.props?.model ?? 'TY-141P'),
  },
  GND: {
    label: 'Ground', box: [-10, 0, 10, 14], pins: [{ name: 'g', at: [0, 0] }],
    draw: () => line(0, 0, 0, 6) + line(-10, 6, 10, 6) + line(-6, 10, 6, 10) + line(-2, 14, 2, 14),
    elements: () => [],
  },
  SUPPLY: {
    label: 'Supply rail', box: [-10, -12, 10, 0], unit: 'V', pins: [{ name: 'v', at: [0, 0] }],
    draw: () => line(0, 0, 0, -10) + line(-10, -10, 10, -10),
    elements: (p, n) => [{ type: 'V', name: p.ref || p.id, p: n('v'), n: GND, dc: p.value ?? 9 }],
  },
  LABEL: {
    // A short line from the pin with a tick at the end; the name sits on top of the line.
    label: 'Net label', box: [0, -14, 40, 4], pins: [{ name: 'n', at: [0, 0] }],
    boxOf: p => [0, -14, labelLen(p), 4],
    draw: p => { const L = labelLen(p); return line(0, 0, L, 0) + line(L, -4, L, 4); },
    elements: () => [],
  },
  IN: {
    label: 'Input jack', box: [-4, -4, 4, 4], pins: [{ name: 'io', at: [0, 0] }],
    draw: () => '<circle class="term" cx="0" cy="0" r="3.5"/>',
    elements: () => [],
  },
  PROBE: {
    // A voltage probe: a short lead and a coloured tip. Not an electrical part.
    label: 'Probe', box: [-2, -24, 24, 2], pins: [{ name: 'p', at: [0, 0] }],
    draw: () => line(0, 0, 10, -10, 'probe-lead') + '<circle class="probe-tip" cx="15" cy="-15" r="6"/>',
    elements: () => [],
  },
  OUT: {
    label: 'Output jack', box: [-4, -4, 4, 4], pins: [{ name: 'io', at: [0, 0] }],
    draw: () => '<circle class="term" cx="0" cy="0" r="3.5"/>',
    elements: () => [],
  },
};

export const OPAMP_KEYS = Object.keys(OPAMP_MODELS);

/** Probe colours, assigned by probe number (P1, P2, …). */
export const PROBE_COLORS = ['#1c7ed6', '#2f9e44', '#ae3ec9', '#0c8599', '#e64980', '#e67700', '#5c940d', '#7048e8'];
export const probeColor = (ref?: string): string => {
  const n = parseInt((ref || '').replace(/\D/g, ''), 10);
  return PROBE_COLORS[((n > 0 ? n : 1) - 1) % PROBE_COLORS.length];
};
