// Device models. Op-amps use a single-pole macromodel: A(s) = A0 / (1 + s·A0 / (2π·GBW)),
// with input resistance between the inputs and an open-loop output resistance.
// Values are typical datasheet figures. The small-signal (AC) analysis uses A0, GBW, Rin and Rout; the
// time-domain simulation also limits the output slew rate and swing (headroom from each supply rail).
import { VT } from './semis';

export interface OpAmpModel {
  label: string;
  /** Open-loop DC gain (V/V); Infinity for ideal. */
  a0: number;
  /** Gain-bandwidth product (Hz). */
  gbw: number;
  /** Differential input resistance (Ω). */
  rin: number;
  /** Open-loop output resistance (Ω). */
  rout: number;
  /** Slew rate (V/µs); Infinity = none. */
  slew: number;
  /** How close the output gets to the negative and positive supply rails (V), single-supply pedal use. */
  headroom: [number, number];
  /**
   * Input bias current (A, typical), drawn by each input: positive flows into the inputs (NPN input
   * stage), negative out of them (PNP). Through large resistors at the inputs it becomes a DC offset,
   * e.g. across clipping diodes in a feedback loop. FET inputs: picoamps.
   */
  ib: number;
  /**
   * The 8-pin package, for the all-pins view: two op-amps (the default: 1 OUT A, 2 −IN A, 3 +IN A,
   * 4 V−, 5 +IN B, 6 −IN B, 7 OUT B, 8 V+), one (2 −IN, 3 +IN, 4 V−, 6 OUT, 7 V+; 1, 5 and 8 offset
   * null or compensation), or the LM386 power amp.
   */
  pkg?: 'single' | 'lm386';
  /** Names for the package's pins 1–8, where they differ from the package's usual ones. */
  pinNames?: string[];
  note?: string;
}

export const OPAMP_MODELS: Record<string, OpAmpModel> = {
  ideal: { label: 'Ideal', a0: Infinity, gbw: Infinity, rin: Infinity, rout: 0, slew: Infinity, headroom: [0, 0], ib: 0 },
  TL072: { label: 'TL072 (JFET, 3 MHz)', a0: 200e3, gbw: 3e6, rin: 1e12, rout: 100, slew: 13, headroom: [1.5, 1.5], ib: 30e-12 },
  JRC4558: { label: 'JRC4558 (3 MHz)', a0: 100e3, gbw: 3e6, rin: 5e6, rout: 75, slew: 1.7, headroom: [1.2, 1.2], ib: 25e-9 },
  NE5532: { label: 'NE5532 (10 MHz)', a0: 100e3, gbw: 10e6, rin: 300e3, rout: 50, slew: 9, headroom: [1.5, 1.5], ib: 200e-9 },
  OPA2134: { label: 'OPA2134 (FET, 8 MHz)', a0: 1e6, gbw: 8e6, rin: 1e13, rout: 50, slew: 20, headroom: [1, 1], ib: 5e-12 },
  LM741: { label: 'LM741 (1 MHz)', a0: 200e3, gbw: 1e6, rin: 2e6, rout: 75, slew: 0.5, headroom: [1.5, 1.5], ib: 80e-9, pkg: 'single' },
  LM358: { label: 'LM358 (1 MHz)', a0: 100e3, gbw: 1e6, rin: 10e6, rout: 300, slew: 0.3, headroom: [0.02, 1.5], ib: -45e-9 },
  LM308: { label: 'LM308, 30 pF comp. (≈1 MHz)', a0: 300e3, gbw: 1e6, rin: 40e6, rout: 100, slew: 0.3, headroom: [1, 1], ib: 1.5e-9, pkg: 'single',
    pinNames: ['COMP', '−IN', '+IN', 'V−', 'BAL', 'OUT', 'V+', 'COMP'], note: 'Approximate: GBW depends on the compensation cap (between pins 1 and 8, not simulated: 30 pF is assumed).' },
  // LM386: a power amp, not an op-amp. Its inputs are referenced to ground through 50 kΩ, its output
  // sits at half the supply, and its gain is 20, or up to 200 with a capacitor across pins 1 and 8.
  // These figures are for the output stage of its macromodel (see the OA part in the schematic library).
  LM386: { label: 'LM386 (power amp, gain 20–200)', a0: 30e3, gbw: 300e3, rin: 1e12, rout: 0.5, slew: 2, headroom: [0.8, 1], ib: -250e-9, pkg: 'lm386',
    note: 'Approximate: a macromodel of the gain stage (gain 20 with pins 1 and 8 open, 200 with a capacitor between them; 300 kHz bandwidth; output at half the supply). It only comes in its 8-pin view.' },
};

/**
 * `cj`: junction capacitance (F), used as a constant in AC and transient analysis. Zeners also break
 * down in reverse: `ibv` (A) flows at `bv` (V), growing e-fold every `nbv` × VT volts beyond it, as
 * SPICE's BV, IBV and NBV (see `diodeIVm`).
 */
export interface DiodeModel { label: string; spice: string; is: number; n: number; cj: number; approx?: boolean; bv?: number; ibv?: number; nbv?: number }

/** SPICE .model parameters (for export) and the numbers the simulator uses. */
export const DIODE_MODELS: Record<string, DiodeModel> = {
  '1N4148': { label: '1N4148 (silicon)', is: 2.52e-9, n: 1.752, cj: 4e-12, spice: 'D(Is=2.52n Rs=0.568 N=1.752 Cjo=4p M=0.4 tt=20n)' },
  '1N914': { label: '1N914 (silicon)', is: 2.52e-9, n: 1.752, cj: 4e-12, spice: 'D(Is=2.52n Rs=0.568 N=1.752 Cjo=4p M=0.4 tt=20n)' },
  // 1S1588: a Japanese 1N4148-type switching diode (Boss, Ibanez), modelled as a 1N4148 with a higher
  // forward drop (≈ 1 V at 10 mA, ≈ 0.8 V at the 0.1 mA typical of a clipping stage).
  '1S1588': { label: '1S1588 (silicon, Vf ≈ 1 V)', is: 2.58e-12, n: 1.752, cj: 3e-12, spice: 'D(Is=2.58p Rs=0.568 N=1.752 Cjo=3p M=0.4 tt=20n)', approx: true },
  // BAT41: 100 V small-signal Schottky. No maker's SPICE model; fitted to the datasheet (Vf ≤ 0.45 V at
  // 1 mA, ≈ 1 V at 200 mA, 2 pF): about 0.28 V at 0.1 mA and 0.38 V at 1 mA.
  BAT41: { label: 'BAT41 (Schottky)', is: 1.8e-7, n: 1.7, cj: 2e-12, spice: 'D(Is=180n Rs=1.4 N=1.7 Cjo=2p M=0.3 BV=100)', approx: true },
  // 1N34A: germanium, ≈ 0.25 V at 1 mA (typical of measured parts; samples vary).
  '1N34A': { label: '1N34A (germanium)', is: 5.9e-7, n: 1.3, cj: 1e-12, spice: 'D(Is=590n Rs=7 N=1.3 Cjo=1p)', approx: true },
  LED_RED: { label: 'Red LED', is: 1e-19, n: 1.6, cj: 20e-12, spice: 'D(Is=1e-19 N=1.6 Rs=4 Cjo=20p)', approx: true },
  // 1N5819 and 1N4007: the manufacturer models LTspice ships (onsemi, Diodes Inc.), less Rs.
  '1N5819': { label: '1N5819 (Schottky, 1 A)', is: 31.7e-6, n: 1.373, cj: 110e-12, spice: 'D(Is=31.7u Rs=.051 N=1.373 Cjo=110p M=.35 Eg=.69 Xti=2)' },
  '1N4007': { label: '1N4007 (rectifier, 1 A)', is: 90e-12, n: 1.4, cj: 30e-12, spice: 'D(Is=90p Rs=40m N=1.4 Cjo=30p TT=5u)' },
  // Zeners (onsemi 1N52xxB datasheet): Vz at Izt = 20 mA, fitted to its knee figures (Zzk at 0.25 mA,
  // leakage IR at VR). Low-voltage zeners have very soft knees: a 2.4 V part passes 0.1 mA at about
  // 1.1 V and 1 mA at about 1.7 V, so as clippers they round off well below their rated voltage.
  // Forward: the 1N750's (an onsemi DO-35 zener in LTspice's library). Capacitance is a rough guess.
  '1N5221B': { label: '1N5221B (zener, 2.4 V)', is: 0.88e-15, n: 1, cj: 300e-12, bv: 2.4, ibv: 20e-3, nbv: 9.5, spice: 'D(Is=0.88f N=1 BV=2.4 IBV=20m NBV=9.5 Cjo=300p)', approx: true },
  '1N5222B': { label: '1N5222B (zener, 2.5 V)', is: 0.88e-15, n: 1, cj: 300e-12, bv: 2.5, ibv: 20e-3, nbv: 9.5, spice: 'D(Is=0.88f N=1 BV=2.5 IBV=20m NBV=9.5 Cjo=300p)', approx: true },
  '1N5231B': { label: '1N5231B (zener, 5.1 V)', is: 0.88e-15, n: 1, cj: 150e-12, bv: 5.1, ibv: 20e-3, nbv: 4, spice: 'D(Is=0.88f N=1 BV=5.1 IBV=20m NBV=4 Cjo=150p)', approx: true },
  '1N5242B': { label: '1N5242B (zener, 12 V)', is: 0.88e-15, n: 1, cj: 60e-12, bv: 12, ibv: 20e-3, nbv: 2, spice: 'D(Is=0.88f N=1 BV=12 IBV=20m NBV=2 Cjo=60p)', approx: true },
};

/** A zener's breakdown "saturation current": the reverse junction carries ibv at bv. */
export const zenerIs = (m: Pick<DiodeModel, 'bv' | 'ibv' | 'nbv'>): number => (m.bv && m.ibv && m.nbv ? m.ibv * Math.exp(-m.bv / (m.nbv * VT)) : 0);
/** Reverse voltage across a zener at reverse current i (A), as the simulator models it. */
export const zenerVz = (m: Pick<DiodeModel, 'bv' | 'ibv' | 'nbv'>, i: number): number =>
  (m.bv ?? 0) + (m.nbv ?? 1) * VT * Math.log((i + zenerIs(m)) / (m.ibv ?? 1));

export const diodeModel = (key: string): DiodeModel => DIODE_MODELS[key] || DIODE_MODELS['1N4148'];

/** Forward voltage at current i (A), as the simulator models the diode (thermal voltage at 300 K). */
export const diodeVf = (m: Pick<DiodeModel, 'is' | 'n'>, i: number): number => m.n * VT * Math.log(i / m.is + 1);
export const opAmpModel = (key: string): OpAmpModel => OPAMP_MODELS[key] || OPAMP_MODELS.ideal;

/**
 * Charge pumps (switched-capacitor voltage converters), as the supply they make: an inverter gives
 * −V+ (a −9 V rail from a 9 V battery, for ±9 V op-amps) and a doubler about 2 × V+ less two diode
 * drops (18 V-ish from 9 V, for headroom). Each is a source behind its output resistance that draws its
 * output current (twice it for a doubler) plus its quiescent current from V+. The switching itself
 * (5–35 kHz, far above the audio band) isn't simulated.
 *
 * Two families share the 8-pin layout (CAP+ 2, GND 3, CAP− 4, OUT 5, OSC 7, V+ 8): the LT1054 (pin 1
 * FB/shutdown, 6 REF) and the 7660 type (ICL7660S, LTC1044: pin 1 BOOST, which speeds the oscillator up
 * when tied to V+, and 6 LV, for low supplies).
 */
export interface PumpModel {
  label: string; family: 'lt1054' | '7660';
  /** Output resistance (Ω), inverter, as the datasheet gives it (with its test circuit's capacitors). */ rout: number;
  /** Quiescent supply current (A). */ iq: number;
  /** Highest supply (V+ to GND) it's rated for (V). */ vmax: number;
  /** The 8-pin view: oscillator frequency (Hz), the oscillator's own timing capacitance (F; a capacitor on OSC adds to it), the LT1054's reference (V). */
  fosc: number; ct: number; vref?: number;
  /** 7660 type: how much BOOST (pin 1) to V+ speeds the oscillator up. */ boost?: number;
  /**
   * 7660 type: the switches' resistance (Ω, all four in the path), for the 8-pin view's rsw + 1 / (f/2 × C1):
   * the pump capacitor is charged and discharged once per two oscillator periods (ICL7660S datasheet).
   */
  rsw?: number;
  /** LTspice's own model of the chip, if it has one, for the export note. */ ltspice?: string;
  note?: string;
}
export const PUMP_MODELS: Record<string, PumpModel> = {
  LT1054: { label: 'LT1054 (25 kHz)', family: 'lt1054', rout: 10, iq: 2.5e-3, vmax: 15, fosc: 25e3, ct: 150e-12, vref: 2.5, ltspice: 'LT1054', note: 'LT1054 datasheet: 10 Ω output resistance (typical, inverter, 100 µF capacitors), 2.5 mA quiescent current.' },
  LTC1044: { label: 'LTC1044 (7660 type, 5 kHz, 9 V max)', family: '7660', rout: 100, iq: 60e-6, vmax: 9, fosc: 5e3, ct: 15e-12, boost: 7, rsw: 45, ltspice: 'LTC1044',
    note: 'LTC1044 datasheet: 1.5–9 V supply (9.5 V absolute maximum); 100 Ω output resistance (typical, 20 mA, 5 kHz, 10 µF), 60 Ω at 10 kHz; 60 µA quiescent current; BOOST to V+ raises the frequency about 7 times.' },
  ICL7660S: { label: 'ICL7660S (7660 type, 10 kHz, 12 V max)', family: '7660', rout: 60, iq: 80e-6, vmax: 12, fosc: 10e3, ct: 11e-12, boost: 3.5, rsw: 46,
    note: 'ICL7660S datasheet: 1.5–12 V supply (13 V absolute maximum; LV must be left open above 3.5 V); 60 Ω output resistance (typical, 20 mA, 10 µF); 80 µA quiescent current; 10 kHz, 35 kHz with BOOST to V+.' },
};
/**
 * The 8-pin view's output resistance and switching frequency. The oscillator runs at fosc × ct / (ct + C)
 * with a capacitor C on OSC (and, for the 7660 type, `boost` times faster with BOOST on V+). LT1054: the
 * switches' resistance (the datasheet's figure, less what its 100 µF capacitors add) plus the pump
 * capacitor's 1 / (f × C1). 7660 type: rsw + 1 / (f/2 × C1). Either grows as C1 shrinks or the
 * oscillator is slowed.
 */
export function pumpRout(m: PumpModel, c1: number, cosc = 0, boosted = false): { rout: number; f: number } {
  const f = m.fosc * (boosted && m.boost ? m.boost : 1) * m.ct / (m.ct + cosc), c = Math.max(c1, 1e-12);
  if (m.rsw !== undefined) return { rout: m.rsw + 2 / (f * c), f };
  return { rout: m.rout - 1 / (m.fosc * 100e-6) + 1 / (f * c), f };
}
export const pumpModel = (key: string): PumpModel => PUMP_MODELS[key] || PUMP_MODELS.LT1054;
/** A doubler's output: 2 × V+ less two diode drops, here at a 9 V supply (16.8 V), as a fraction. */
export const DOUBLER_GAIN = 2 - 1.2 / 9;

/**
 * Audio transformers: turns ratio (secondary : primary), the primary's inductance (with the secondary
 * open; it sets the low-frequency roll-off), each winding's DC resistance, and whether the windings are
 * centre-tapped (pins 2 and 5). Pins 1 and 4 are the dotted (in-phase) ends.
 */
export interface TransformerModel { label: string; ratio: number; lp: number; rp: number; rs: number; note?: string; approx?: boolean }
export const TRANSFORMER_MODELS: Record<string, TransformerModel> = {
  'TY-141P': {
    label: 'TY-141P (Triad, 10k CT : 10k CT)', ratio: 1, lp: 10, rp: 820, rs: 1070, approx: true,
    note: 'Triad TY-141P datasheet: 1 : 1, 10 kΩ CT both sides, DC resistance 820 Ω (primary, 1–3) and 1070 Ω (secondary, 4–6), 200 Hz–15 kHz ±2 dB, 4 mA DC unbalance at most. The datasheet gives no inductance: about 10 H is a builder\'s measurement.',
  },
};
export const transformerModel = (key: string): TransformerModel => TRANSFORMER_MODELS[key] || TRANSFORMER_MODELS['TY-141P'];
