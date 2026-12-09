// Semiconductor device models and their large-signal equations (for the DC operating point).
// Parameters follow SPICE conventions. Temperature is fixed at 300 K.

export const VT = 0.025852; // thermal voltage kT/q at 300 K

export interface BjtModel {
  label: string;
  pol: 'npn' | 'pnp';
  is: number;   // saturation current (A)
  bf: number;   // forward beta
  br: number;   // reverse beta
  vaf: number;  // forward Early voltage (V); Infinity = none
  cje: number;  // B–E junction capacitance (F), used as a constant in AC
  cjc: number;  // B–C junction capacitance (F)
  spice: string;
  approx?: boolean;
  /**
   * Germanium parts, picked by measurement: the normal spread of their gain (hFE) and of their leakage
   * (Iceo: collector to emitter with the base open, as transistor testers show it, in A), with the
   * typical leakage. Each part's Properties can set its own within (or beyond) these. For these types
   * `bf` is the gain as measured, at Vce = GAIN_VCE: the model's own (at Vce = 0) is a little lower, as
   * the Early effect raises the gain with Vce.
   */
  gain?: [number, number];
  leak?: { range: [number, number]; typ: number };
}

export interface JfetModel {
  label: string;
  pol: 'n' | 'p';
  vto: number;    // pinch-off (threshold) voltage (V): negative for N-channel
  beta: number;   // transconductance parameter (A/V²); Idss = beta · vto²
  lambda: number; // channel-length modulation (1/V)
  cgs: number; cgd: number;
  spice: string;
  approx?: boolean;
}

export const BJT_MODELS: Record<string, BjtModel> = {
  '2N3904': { label: '2N3904 (Si NPN)', pol: 'npn', is: 6.734e-15, bf: 416.4, br: 0.7371, vaf: 74.03, cje: 4.493e-12, cjc: 3.638e-12,
    spice: 'NPN(Is=6.734f Xti=3 Eg=1.11 Vaf=74.03 Bf=416.4 Ne=1.259 Ise=6.734f Ikf=66.78m Xtb=1.5 Br=.7371 Nc=2 Isc=0 Ikr=0 Rc=1 Cjc=3.638p Mjc=.3085 Vjc=.75 Fc=.5 Cje=4.493p Mje=.2593 Vje=.75 Tr=239.5n Tf=301.2p Itf=.4 Vtf=4 Xtf=2 Rb=10)' },
  '2N5088': { label: '2N5088 (Si NPN, high gain, low noise)', pol: 'npn', is: 5.911e-15, bf: 1122, br: 1.271, vaf: 62.37, cje: 4.973e-12, cjc: 4.017e-12,
    spice: 'NPN(Is=5.911f Xti=3 Eg=1.11 Vaf=62.37 Bf=1.122K Ne=1.394 Ise=5.911f Ikf=14.92m Xtb=1.5 Br=1.271 Nc=2 Isc=0 Ikr=0 Rc=1.61 Cjc=4.017p Mjc=.3174 Vjc=.75 Fc=.5 Cje=4.973p Mje=.4146 Vje=.75 Tr=4.673n Tf=821.7p Itf=.35 Vtf=4 Xtf=7 Rb=10)' },
  '2N5089': { label: '2N5089 (Si NPN, very high gain, low noise)', pol: 'npn', is: 5.911e-15, bf: 1434, br: 1.262, vaf: 62.37, cje: 4.973e-12, cjc: 4.017e-12,
    spice: 'NPN(Is=5.911f Xti=3 Eg=1.11 Vaf=62.37 Bf=1.434K Ne=1.421 Ise=5.911f Ikf=14.92m Xtb=1.5 Br=1.262 Nc=2 Isc=0 Ikr=0 Rc=1.61 Cjc=4.017p Mjc=.3174 Vjc=.75 Fc=.5 Cje=4.973p Mje=.4146 Vje=.75 Tr=4.673n Tf=821.7p Itf=.35 Vtf=4 Xtf=7 Rb=10)' },
  '2N3906': { label: '2N3906 (Si PNP)', pol: 'pnp', is: 1.41e-15, bf: 180.7, br: 4.977, vaf: 18.7, cje: 8.063e-12, cjc: 9.728e-12,
    spice: 'PNP(Is=1.41f Xti=3 Eg=1.11 Vaf=18.7 Bf=180.7 Ne=1.5 Ise=0 Ikf=80m Xtb=1.5 Br=4.977 Nc=2 Isc=0 Ikr=0 Rc=2.5 Cjc=9.728p Mjc=.5776 Vjc=.75 Fc=.5 Cje=8.063p Mje=.3677 Vje=.75 Tr=33.42n Tf=179.3p Itf=.4 Vtf=4 Xtf=6 Rb=10)' },
  // 2N4401 / 2N4403: general-purpose 600 mA pair, often pass transistors in pedal supplies. Simplified
  // cards with the typical gain over 1–150 mA (datasheet hFE: 100–300 at 150 mA, at least 80 / 100 at 10 mA).
  '2N4401': { label: '2N4401 (Si NPN, 600 mA)', pol: 'npn', is: 2.6e-14, bf: 150, br: 1, vaf: 90, cje: 2.4e-11, cjc: 1.1e-11,
    spice: 'NPN(Is=26f Bf=150 Br=1 Vaf=90 Cje=24p Cjc=11p Tf=470p)', approx: true },
  '2N4403': { label: '2N4403 (Si PNP, 600 mA)', pol: 'pnp', is: 2e-15, bf: 150, br: 3.6, vaf: 115, cje: 2e-11, cjc: 1.5e-11,
    spice: 'PNP(Is=2f Bf=150 Br=3.6 Vaf=115 Cje=20p Cjc=15p Tf=600p)', approx: true },
  BC109: { label: 'BC109 (Si NPN, high gain)', pol: 'npn', is: 1.8e-14, bf: 400, br: 35.5, vaf: 80, cje: 1.3e-11, cjc: 4e-12,
    spice: 'NPN(Is=1.8e-14 Bf=400 Br=35.5 Vaf=80 Cje=13p Cjc=4p)', approx: true },
  BC549C: { label: 'BC549C (Si NPN, high gain, low noise)', pol: 'npn', is: 2.39e-14, bf: 494, br: 7.6, vaf: 63, cje: 1.36e-11, cjc: 3.7e-12,
    spice: 'NPN(Is=23.9f Bf=494 Br=7.6 Vaf=63 Cje=13.6p Cjc=3.7p Tf=440p)', approx: true },
  AC128: { label: 'AC128 (Ge PNP)', pol: 'pnp', is: 2e-6, bf: 110, br: 5, vaf: 40, cje: 2e-11, cjc: 1e-11,
    spice: 'PNP(Is=2u Bf=110 Br=5 Vaf=40 Cje=20p Cjc=10p)', approx: true, gain: [55, 175], leak: { range: [100e-6, 500e-6], typ: 250e-6 } },
  // Germanium small-signal PNPs. Gains are the middle of each type's datasheet band (real parts spread
  // widely, so builders measure and pick them). Is gives the low Ge base-emitter voltage (about 0.2 V at
  // 1 mA in the alloy types). The slow alloy-junction types (fT of a few hundred kHz to a couple of MHz)
  // carry their base charge in Cje, taken at about 1 mA (Cje ≈ gm / 2πfT), so their treble rolls off as
  // the real ones do; the SPICE cards use Tf instead. Leakage is a constant collector–base current
  // (Iceo ÷ (gain + 1)), the typical one unless a part sets its own. The leakage ranges are rough: what
  // builders commonly measure on these types, not datasheet limits.
  OC71: { label: 'OC71 (Ge PNP, gain ≈ 47)', pol: 'pnp', is: 5e-7, bf: 47, br: 3, vaf: 30, cje: 1.2e-8, cjc: 1.2e-11,
    spice: 'PNP(Is=500n Bf=47 Br=3 Vaf=30 Cje=20p Cjc=12p Tf=320n)', approx: true, gain: [30, 75], leak: { range: [50e-6, 300e-6], typ: 150e-6 } },
  NKT275: { label: 'NKT275 (Ge PNP, gain 30–90)', pol: 'pnp', is: 5e-7, bf: 60, br: 3, vaf: 30, cje: 4e-9, cjc: 1e-11,
    spice: 'PNP(Is=500n Bf=60 Br=3 Vaf=30 Cje=20p Cjc=10p Tf=110n)', approx: true, gain: [30, 90], leak: { range: [50e-6, 400e-6], typ: 200e-6 } },
  GT308B: { label: 'GT308B / ГТ308Б (Ge PNP, RF, gain 50–120)', pol: 'pnp', is: 2e-8, bf: 85, br: 3, vaf: 30, cje: 5e-11, cjc: 8e-12,
    spice: 'PNP(Is=20n Bf=85 Br=3 Vaf=30 Cje=10p Cjc=8p Tf=1n)', approx: true, gain: [50, 120], leak: { range: [5e-6, 100e-6], typ: 30e-6 } },
  MP16B: { label: 'MP16B / МП16Б (Ge PNP, gain 45–100)', pol: 'pnp', is: 5e-7, bf: 72, br: 3, vaf: 30, cje: 3e-9, cjc: 4e-11,
    spice: 'PNP(Is=500n Bf=72 Br=3 Vaf=30 Cje=20p Cjc=40p Tf=80n)', approx: true, gain: [45, 100], leak: { range: [20e-6, 300e-6], typ: 100e-6 } },
  MP40A: { label: 'MP40A / МП40А (Ge PNP, gain 20–40)', pol: 'pnp', is: 5e-7, bf: 30, br: 3, vaf: 30, cje: 6e-9, cjc: 4e-11,
    spice: 'PNP(Is=500n Bf=30 Br=3 Vaf=30 Cje=20p Cjc=40p Tf=160n)', approx: true, gain: [20, 40], leak: { range: [50e-6, 400e-6], typ: 200e-6 } },
  '1T313V': { label: '1T313V / 1Т313В (Ge PNP, RF, gain 20–70)', pol: 'pnp', is: 2e-8, bf: 45, br: 3, vaf: 30, cje: 2e-11, cjc: 2.5e-12,
    spice: 'PNP(Is=20n Bf=45 Br=3 Vaf=30 Cje=5p Cjc=2.5p Tf=350p)', approx: true, gain: [20, 70], leak: { range: [0, 50e-6], typ: 10e-6 } },
};

export const JFET_MODELS: Record<string, JfetModel> = {
  // J201 and 2N5460: the manufacturer models LTspice ships (Linear Systems, Siliconix), less Rd/Rs.
  J201: { label: 'J201 (N-JFET, low Vp)', pol: 'n', vto: -0.93, beta: 1.07e-3, lambda: 6.75e-3, cgs: 1e-12, cgd: 1e-12,
    spice: 'NJF(Beta=1.07m Vto=-0.93 Lambda=6.75m Is=1.72f Rd=10 Rs=12 Cgd=1p Cgs=1p)' },
  '2N5457': { label: '2N5457 (N-JFET)', pol: 'n', vto: -1.8, beta: 1.0e-3, lambda: 0.01, cgs: 4e-12, cgd: 1.5e-12,
    spice: 'NJF(Vto=-1.8 Beta=1m Lambda=10m Cgs=4p Cgd=1.5p)', approx: true },
  MPF102: { label: 'MPF102 (N-JFET)', pol: 'n', vto: -3, beta: 0.67e-3, lambda: 0.01, cgs: 4.5e-12, cgd: 1.5e-12,
    spice: 'NJF(Vto=-3 Beta=0.67m Lambda=10m Cgs=4.5p Cgd=1.5p)', approx: true },
  '2N5460': { label: '2N5460 (P-JFET)', pol: 'p', vto: -3.4, beta: 1.0e-3, lambda: 0.01, cgs: 5e-12, cgd: 5e-12,
    spice: 'PJF(Is=1.5p Vto=-3.4 Beta=1.0m Lambda=10m Rd=10 Rs=10 Cgs=5p Cgd=5p)' },
};

/**
 * Enhancement MOSFET, SPICE level 1 (square law) with the source tied to the body, plus the
 * body diode (source → drain for N-channel). Discrete parts' thresholds vary widely between
 * samples (2N7000: roughly 0.8–3 V), so every preset is approximate. In the SPICE cards, Cgso/Cgdo are per
 * metre of width, so instances are written with W=L=1 (W/L = 1, as Kp assumes).
 */
export interface MosModel {
  label: string;
  pol: 'n' | 'p';
  vth: number;    // threshold magnitude (V)
  kp: number;     // transconductance parameter KP·W/L (A/V²): Id = kp/2 · (Vgs − Vth)² in saturation
  lambda: number; // channel-length modulation (1/V)
  cgs: number; cgd: number;
  bodyIs: number; bodyN: number; // body diode
  spice: string;
  approx?: boolean;
}

export const MOS_MODELS: Record<string, MosModel> = {
  '2N7000': { label: '2N7000 (N-MOSFET)', pol: 'n', vth: 2.0, kp: 0.1, lambda: 0.01, cgs: 20e-12, cgd: 5e-12, bodyIs: 1e-13, bodyN: 1.2,
    spice: 'NMOS(Level=1 Vto=2 Kp=0.1 Lambda=10m Is=100f Cgso=20p Cgdo=5p)', approx: true },
  BS170: { label: 'BS170 (N-MOSFET)', pol: 'n', vth: 2.1, kp: 0.12, lambda: 0.01, cgs: 24e-12, cgd: 5e-12, bodyIs: 1e-13, bodyN: 1.2,
    spice: 'NMOS(Level=1 Vto=2.1 Kp=0.12 Lambda=10m Is=100f Cgso=24p Cgdo=5p)', approx: true },
  BS250: { label: 'BS250 (P-MOSFET)', pol: 'p', vth: 2.4, kp: 0.06, lambda: 0.01, cgs: 25e-12, cgd: 6e-12, bodyIs: 1e-13, bodyN: 1.2,
    spice: 'PMOS(Level=1 Vto=-2.4 Kp=0.06 Lambda=10m Is=100f Cgso=25p Cgdo=6p)', approx: true },
};

/**
 * A transistor's model key, with its own gain when it sets one ("OC71@b=62"): a variant of the type's
 * model that every analysis (and the SPICE export) reads through `bjtModel`.
 */
/** The collector–emitter voltage a germanium type's gain is given at (half a 9 V supply; testers use a few volts). */
export const GAIN_VCE = 4.5;
export const bjtKey = (model: string, gain?: number): string => (gain && gain > 0 ? `${model}@b=${+gain.toPrecision(4)}` : model);
const variants = new Map<string, BjtModel>();
/** The model for a key (a variant's base model with its gain), or undefined if the type is unknown. */
export function findBjtModel(k: string): BjtModel | undefined {
  const at = k.indexOf('@b='), base = BJT_MODELS[at < 0 ? k : k.slice(0, at)];
  if (!base || (at < 0 && !base.gain)) return base;
  let m = variants.get(k);
  if (!m) {
    const set = at < 0 ? base.bf : Number(k.slice(at + 3)), hfe = isFinite(set) && set > 0 ? set : base.bf;
    // The gain at Vce = GAIN_VCE (types with a gain range), or as given.
    const bf = base.gain ? +(hfe / (1 + GAIN_VCE / base.vaf)).toPrecision(4) : hfe;
    m = { ...base, bf, spice: base.spice.replace(/Bf=[\d.]+[kK]?/, `Bf=${bf}`) };
    variants.set(k, m);
  }
  return m;
}
export const bjtModel = (k: string): BjtModel => findBjtModel(k) || BJT_MODELS['2N3904'];
export const mosModel = (k: string): MosModel => MOS_MODELS[k] || MOS_MODELS['2N7000'];
export const jfetModel = (k: string): JfetModel => JFET_MODELS[k] || JFET_MODELS.J201;

/* ---------- Large-signal equations ---------- */
const MAX_EXP = 80;
/** exp with linear continuation past MAX_EXP, so Newton steps can't overflow. */
export function safeExp(x: number): number {
  if (x < MAX_EXP) return Math.exp(x);
  const e = Math.exp(MAX_EXP);
  return e * (1 + x - MAX_EXP);
}

/** SPICE junction-voltage limiting: keeps each Newton step on an exponential junction sane. */
export function pnjlim(vnew: number, vold: number, vt: number, vcrit: number): number {
  if (vnew > vcrit && Math.abs(vnew - vold) > 2 * vt) {
    if (vold > 0) {
      const arg = 1 + (vnew - vold) / vt;
      return arg > 0 ? vold + vt * Math.log(arg) : vcrit;
    }
    return vt * Math.log(vnew / vt);
  }
  return vnew;
}
export const vcrit = (is: number, nvt: number): number => nvt * Math.log(nvt / (Math.SQRT2 * is));

/** Diode current and conductance at junction voltage v. */
export function diodeIV(v: number, is: number, n: number): { i: number; g: number } {
  const nvt = n * VT, e = safeExp(v / nvt);
  return { i: is * (e - 1), g: (is / nvt) * (v / nvt < MAX_EXP ? e : Math.exp(MAX_EXP)) };
}

/** A diode's junction parameters; zeners add reverse breakdown (SPICE's BV, IBV, NBV). */
export interface JunctionModel { is: number; n: number; bv?: number; ibv?: number; nbv?: number }
/** A zener's breakdown "junction": n·VT, the current at bv, and where SPICE-style step limiting kicks in. Null for a plain diode. */
function breakdown(m: JunctionModel): { bv: number; ibv: number; nvt: number; vcrit: number } | null {
  if (!m.bv || !m.ibv || !m.nbv) return null;
  const nvt = m.nbv * VT;
  // vcrit(is, nvt) with is = ibv·exp(−bv/nvt), written so a sharp, high-voltage zener's tiny is can't underflow.
  return { bv: m.bv, ibv: m.ibv, nvt, vcrit: m.bv + nvt * Math.log(nvt / (Math.SQRT2 * m.ibv)) };
}

/**
 * Diode current and conductance at v, breakdown included: a zener is modelled as the diode plus a
 * second, reversed junction that carries ibv at v = −bv and grows e-fold every nbv·VT beyond it (as
 * SPICE's breakdown current, −IBV·exp(−(v + BV)/(NBV·VT))), offset so that no current flows at 0 V.
 * Its exponent is taken from bv, so a 12 V zener's (≈ e^−230 at 0 V) stays in range.
 */
export function diodeIVm(v: number, m: JunctionModel): { i: number; g: number } {
  const f = diodeIV(v, m.is, m.n), b = breakdown(m);
  if (!b) return f;
  const x = (-v - b.bv) / b.nvt, e = safeExp(x), i0 = b.ibv * Math.exp(-b.bv / b.nvt);
  const ir = b.ibv * e - i0, gr = (b.ibv / b.nvt) * (x < 80 ? e : Math.exp(80));
  return { i: f.i - ir, g: f.g + gr };
}

/** Newton-step limiting for a diode's junction voltage: forward as SPICE does, and mirrored into breakdown for a zener. */
export function diodeLimit(vnew: number, vold: number, m: JunctionModel): number {
  const b = breakdown(m);
  if (b && vnew < 0) return -pnjlim(-vnew, -vold, b.nvt, b.vcrit);
  const nvt = m.n * VT;
  return pnjlim(vnew, vold, nvt, vcrit(m.is, nvt));
}

/**
 * NPN transport model with forward Early effect, in terms of vbe and vbc (for a PNP, pass the
 * negated voltages and negate the resulting currents). Returns collector and base currents
 * (into the device) and their partial derivatives.
 */
export function bjtIV(vbe: number, vbc: number, m: BjtModel) {
  const fwd = diodeIV(vbe, m.is, 1), rev = diodeIV(vbc, m.is, 1);
  const q = isFinite(m.vaf) ? 1 - vbc / m.vaf : 1;
  const ict = (fwd.i - rev.i) * q;
  const ic = ict - rev.i / m.br;
  const ib = fwd.i / m.bf + rev.i / m.br;
  const dvaf = isFinite(m.vaf) ? (fwd.i - rev.i) / m.vaf : 0;
  return {
    ic, ib,
    dic_dvbe: fwd.g * q,
    dic_dvbc: -rev.g * q - dvaf - rev.g / m.br,
    dib_dvbe: fwd.g / m.bf,
    dib_dvbc: rev.g / m.br,
  };
}

/** N-channel enhancement MOSFET channel current: the JFET square law with a positive threshold. */
export const mosIV = (vgs: number, vds: number, m: MosModel) =>
  jfetIV(vgs, vds, { vto: m.vth, beta: m.kp / 2, lambda: m.lambda });

/**
 * N-channel Shichman–Hodges JFET (for P-channel, pass negated voltages and negate the current).
 * Handles vds < 0 by swapping drain and source. Returns drain current and its derivatives.
 */
export function jfetIV(vgs: number, vds: number, m: Pick<JfetModel, 'vto' | 'beta' | 'lambda'>): { id: number; gm: number; gds: number; region: 'cutoff' | 'linear' | 'saturation' } {
  if (vds < 0) {
    // Swap: the "source" is now the higher-potential terminal.
    const r = jfetIV(vgs - vds, -vds, m);
    // id(vgs, vds) = −id'(vgd, −vds); chain rule back to (vgs, vds).
    return { id: -r.id, gm: -r.gm, gds: r.gm + r.gds, region: r.region };
  }
  const vgst = vgs - m.vto;
  if (vgst <= 0) return { id: 0, gm: 0, gds: 0, region: 'cutoff' };
  const lam = 1 + m.lambda * vds;
  if (vds < vgst) {
    const id = m.beta * vds * (2 * vgst - vds) * lam;
    return { id, gm: 2 * m.beta * vds * lam, gds: m.beta * (2 * vgst - 2 * vds) * lam + m.beta * vds * (2 * vgst - vds) * m.lambda, region: 'linear' };
  }
  const id = m.beta * vgst * vgst * lam;
  return { id, gm: 2 * m.beta * vgst * lam, gds: m.beta * vgst * vgst * m.lambda, region: 'saturation' };
}
