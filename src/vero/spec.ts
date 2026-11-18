// What goes on a veroboard for a schematic: the parts that sit on the board (with their footprints and
// pinouts), the pads for wires to off-board parts (jacks, pots, switches, power), and every net the
// board must make. The layout generator places this; the checker proves the board makes exactly these nets.
import { fmtEng } from '../core/units';
import { dcOp } from '../engine/dc';
import { GND } from '../engine/netlist';
import { opAmpModel } from '../engine/models';
import { knobName } from '../builder/sim';
import { extract, type Extraction } from '../schematic/extract';
import { opAmpView, pumpAllPins } from '../schematic/library';
import type { SchPart, Schematic } from '../schematic/types';

/**
 * - axial: a lying part (resistor, film cap, diode) with at least one hole between its leads;
 * - standing: an upright part (electrolytic, LED) whose leads may be in neighbouring holes;
 * - to92: three leads in neighbouring holes down one column; dip8: an 8-pin chip across the strips;
 * - pad: a hole at the end of a strip for a wire to an off-board part.
 */
export type Shape = 'axial' | 'standing' | 'to92' | 'dip8' | 'pad';

export interface SpecPin {
  /** Net this pin must connect to. Unused chip pins get a net of their own (they must touch nothing). */
  net: string;
  /** Shown at the hole: a transistor's E/B/C, a chip's pin number, + on an electrolytic. */
  label?: string;
}

export interface SpecItem {
  id: string;
  /** Reference(s) shown on the board, e.g. "R1", "U1/U2". */
  ref: string;
  shape: Shape;
  /** The schematic part kind ('R', 'C', 'D', 'NPN', 'OA' …; 'PAD' for pads), for drawing. */
  kind: string;
  /** Value or part number, e.g. "10k", "2N7000". */
  value: string;
  /** Leads in footprint order: two-lead parts as drawn (diodes anode then cathode), TO-92 left to right
   *  seen from the flat face, DIP pins 1–8. */
  pins: SpecPin[];
  /** Diodes: the cathode (band) is pin 2. Electrolytics: the + lead is pin 1 when known. */
  polarized?: boolean;
  /** Pads: which edge (the input on the left, the output on the right), or either. */
  side?: 'left' | 'right';
  /** Pinout to check against the part's datasheet, e.g. "2N7000 (TO-92, flat face toward you): S G D". */
  pinout?: string;
  /** Capacitors under 1 nF: a ceramic disc (drawn as one). */
  ceramic?: boolean;
  /** Where the part is in the signal path, 0 at the input to 1 at the output (absent if unknown). */
  flow?: number;
}

export interface BoardSpec {
  items: SpecItem[];
  /** Wires between off-board parts only (e.g. "Volume 2 → Output"). */
  offBoard: string[];
  /** Notes for the builder (pinouts to check, implied connections, unused op-amp halves). */
  notes: string[];
  warnings: string[];
  /** Problems that stop a layout (parts that can't be built as drawn). */
  errors: string[];
  /** The ground and main supply nets, laid out as the bottom and top strips where possible. */
  ground?: string;
  supply?: string;
}

/** TO-92 pinouts, left to right with the flat face toward you and the leads down. */
interface Pinout { order: [string, string, string]; pkg: string; sure: boolean }
const PINOUTS: Record<string, Pinout> = {
  '2N3904': { order: ['e', 'b', 'c'], pkg: 'TO-92', sure: true },
  '2N3906': { order: ['e', 'b', 'c'], pkg: 'TO-92', sure: true },
  '2N5088': { order: ['e', 'b', 'c'], pkg: 'TO-92', sure: true },
  '2N5089': { order: ['e', 'b', 'c'], pkg: 'TO-92', sure: true },
  BC109: { order: ['e', 'b', 'c'], pkg: 'TO-18 metal can, tab next to E', sure: false },
  AC128: { order: ['e', 'b', 'c'], pkg: 'TO-1 metal can, dot next to C', sure: false },
  BC549C: { order: ['c', 'b', 'e'], pkg: 'TO-92', sure: true },
  OC71: { order: ['c', 'b', 'e'], pkg: 'glass, painted black, red dot by C', sure: false },
  NKT275: { order: ['e', 'b', 'c'], pkg: 'metal can', sure: false },
  GT308B: { order: ['e', 'b', 'c'], pkg: 'metal can', sure: false },
  MP16B: { order: ['e', 'b', 'c'], pkg: 'metal can', sure: false },
  MP40A: { order: ['e', 'b', 'c'], pkg: 'metal can', sure: false },
  '1T313V': { order: ['e', 'b', 'c'], pkg: 'metal can', sure: false },
  J201: { order: ['d', 's', 'g'], pkg: 'TO-92', sure: true },
  '2N5457': { order: ['d', 's', 'g'], pkg: 'TO-92', sure: true },
  MPF102: { order: ['d', 's', 'g'], pkg: 'TO-92', sure: true },
  '2N5460': { order: ['d', 's', 'g'], pkg: 'TO-92', sure: false },
  '2N7000': { order: ['s', 'g', 'd'], pkg: 'TO-92', sure: true },
  BS170: { order: ['d', 'g', 's'], pkg: 'TO-92', sure: true },
  BS250: { order: ['d', 'g', 's'], pkg: 'TO-92 / E-line', sure: false },
};
const DEFAULT_ORDER: Record<string, [string, string, string]> = {
  NPN: ['e', 'b', 'c'], PNP: ['e', 'b', 'c'], NJF: ['d', 's', 'g'], PJF: ['d', 's', 'g'], NMOS: ['s', 'g', 'd'], PMOS: ['s', 'g', 'd'],
};
const DEFAULT_MODEL: Record<string, string> = { NPN: '2N3904', PNP: '2N3906', NJF: 'J201', PJF: '2N5460', NMOS: '2N7000', PMOS: 'BS250' };

/** Electrolytics and other big caps stand up; smaller caps lie like resistors. */
const STANDING_C = 1e-6;
/** Smaller caps are ceramic discs; between the two, box film caps. */
const CERAMIC_C = 1e-9;
/** The ground net's pad label. */
export const GROUND_LABEL = 'Ground';

const refOf = (p: SchPart) => p.ref || p.id;
const ohms = (v: number | undefined) => fmtEng(v, '').replace(/\s/g, '');

export function boardSpec(doc: Schematic, ex: Extraction = extract(doc)): BoardSpec {
  const items: SpecItem[] = [], offBoard: string[] = [], notes: string[] = [], warnings: string[] = [], errors: string[] = [];
  const net = (p: SchPart, pin: string) => ex.pinNet.get(`${p.id}:${pin}`) ?? `nc:${p.id}:${pin}`;
  const own = (id: string, pin: string) => `nc:${id}:${pin}`;
  if (ex.issues.some(i => i.severity === 'error')) errors.push('Fix the errors under Checks first.');

  // The main supply (the highest supply rail) powers op-amps whose supply pins aren't drawn.
  const supplies = doc.parts.filter(p => p.kind === 'SUPPLY');
  const main = supplies.slice().sort((a, b) => (b.value ?? 9) - (a.value ?? 9))[0];
  const vPlus = main ? net(main, 'v') : '9V';
  if (!main && doc.parts.some(p => p.kind === 'OA')) notes.push('The schematic has no supply: the op-amps are powered from a 9V pad.');

  let op: ReturnType<typeof dcOp> | null = null;
  try { op = dcOp(ex.netlist); if (!op.ok) op = null; } catch { op = null; }

  // Off-board connections, by net: what each pad is for.
  const roles = new Map<string, string[]>();
  const role = (n: string, r: string) => roles.set(n, [...(roles.get(n) ?? []), r]);
  const onBoard = new Set<string>();
  const use = (n: string) => onBoard.add(n);

  const opAmps: SchPart[] = [];
  /** Caps over 1 µF not marked polarised (likely electrolytics drawn without the mark). */
  const bigPlain: string[] = [];
  for (const p of doc.parts) {
    const ref = refOf(p);
    switch (p.kind) {
      case 'R': case 'L': {
        items.push({ id: p.id, ref, kind: p.kind, shape: 'axial', value: p.kind === 'R' ? ohms(p.value) : fmtEng(p.value, 'H'), pins: [{ net: net(p, '1') }, { net: net(p, '2') }] });
        break;
      }
      case 'C': {
        // Polarised only as drawn: + is pin 1 (a warning if the DC voltages say it's in backwards). Big
        // caps stand up either way.
        const polarized = !!p.props?.polar, value = p.value ?? 0, big = value >= STANDING_C || polarized;
        const pins: SpecPin[] = [{ net: net(p, '1') }, { net: net(p, '2') }];
        if (polarized) {
          pins[0].label = '+';
          if (op && op.v(pins[1].net) - op.v(pins[0].net) > 0.05) warnings.push(`${ref} is drawn with its + side at the lower DC voltage: turn it round in the schematic.`);
        } else if (value > STANDING_C) bigPlain.push(`${ref} (${fmtEng(value, 'F').replace(/\s/g, '')})`);
        items.push({ id: p.id, ref, kind: 'C', shape: big ? 'standing' : 'axial', value: fmtEng(value, 'F').replace(/\s/g, '').replace(/F$/, ''), pins, ...(polarized ? { polarized } : {}), ...(!big && value < CERAMIC_C ? { ceramic: true } : {}) });
        break;
      }
      case 'D': case 'LED': {
        items.push({ id: p.id, ref, kind: p.kind, shape: p.kind === 'LED' ? 'standing' : 'axial', value: p.kind === 'LED' ? 'LED' : (p.props?.model ?? '1N4148'),
          pins: [{ net: net(p, 'a') }, { net: net(p, 'k'), label: p.kind === 'LED' ? '−' : undefined }], polarized: true });
        break;
      }
      case 'NPN': case 'PNP': case 'NJF': case 'PJF': case 'NMOS': case 'PMOS': {
        const model = p.props?.model ?? DEFAULT_MODEL[p.kind];
        const po = PINOUTS[model], order = po?.order ?? DEFAULT_ORDER[p.kind];
        const pinout = `${ref} ${model} (${po?.pkg ?? 'TO-92'}, flat face toward you): ${order.map(s => s.toUpperCase()).join(' ')}`;
        items.push({ id: p.id, ref, kind: p.kind, shape: 'to92', value: model, pins: order.map(s => ({ net: net(p, s), label: s.toUpperCase() })), pinout });
        if (!po || !po.sure) notes.push(`${pinout}: check this pinout against your part's datasheet.`);
        break;
      }
      case 'OA': opAmps.push(p); break;
      case 'POT': case 'RHEO': case 'SW': case 'SPDT': case 'ONOFFON': {
        const name = knobName(doc, p);
        const lug = (pin: string): string => {
          if (p.kind === 'POT') return ({ '1': p.props?.reverse ? '3' : '1', w: '2', '3': p.props?.reverse ? '1' : '3' } as Record<string, string>)[pin];
          if (p.kind === 'RHEO') return p.props?.reverse ? ({ '1': '3', '2': '2' } as Record<string, string>)[pin] : pin;
          return ({ c: 'common', a: 'A', b: 'B', '1': '1', '2': '2' } as Record<string, string>)[pin];
        };
        const pins = p.kind === 'POT' ? ['1', 'w', '3'] : p.kind === 'RHEO' || p.kind === 'SW' ? ['1', '2'] : ['c', 'a', 'b'];
        for (const pin of pins) role(net(p, pin), `${name} ${lug(pin)}`);
        break;
      }
      case 'IN': role(net(p, 'io'), 'Input'); break;
      case 'OUT': role(net(p, 'io'), 'Output'); break;
      case 'SUPPLY': {
        role(net(p, 'v'), p.props?.name || `${p.value ?? 9}V`);
        if (p !== main) warnings.push(`${p.props?.name || 'A supply'} (${p.value ?? 9} V) is an ideal supply in the schematic: it gets a pad, but the pedal must make it, e.g. with the Bias supply block's divider.`);
        break;
      }
      case 'PUMP': {
        const model = p.props?.model ?? 'LT1054';
        if (pumpAllPins(p)) {
          // Drawn with all its pins: the chip, pin for pin; its capacitors are the schematic's own.
          items.push({ id: p.id, ref, kind: 'PUMP', shape: 'dip8', value: model, pins: Array.from({ length: 8 }, (_, i) => ({ net: net(p, String(i + 1)), label: String(i + 1) })) });
          break;
        }
        if (p.props?.doubler) {
          // Its diodes and capacitors aren't in the schematic: a ready-made module, or its own little board.
          for (const [pin, r] of [['in', 'V+'], ['gnd', 'GND'], ['out', 'OUT']]) role(net(p, pin), `${ref} ${r}`);
          notes.push(`${ref} (${model} doubler) is wired off the board, with its pump diodes and capacitors (see the ${model} datasheet's doubler circuit), e.g. as a ready-made charge-pump module.`);
          break;
        }
        // The inverter on the board: V+ (8), ground (3), output (5), and its pump capacitor across 2 (+) and 4.
        const id = p.id, pins: SpecPin[] = Array.from({ length: 8 }, (_, k) => ({ net: own(id, String(k + 1)), label: String(k + 1) }));
        pins[7].net = net(p, 'in'); pins[2].net = net(p, 'gnd'); pins[4].net = net(p, 'out');
        pins[1].net = `pump:${id}:+`; pins[3].net = `pump:${id}:-`;
        items.push({ id, ref, kind: 'PUMP', shape: 'dip8', value: model, pins });
        items.push({ id: `pump:${id}`, ref: `${ref}-C`, kind: 'C', shape: 'standing', value: '10µ', pins: [{ net: `pump:${id}:+`, label: '+' }, { net: `pump:${id}:-` }], polarized: true });
        notes.push(`${ref} (${model} inverter): pin 8 V+, 3 ground, 5 output, and a 10 µF pump capacitor (${ref}-C) from pin 2 (+) to pin 4; pins 1, 6 and 7 are left open. Its output needs a 10 µF (or bigger) capacitor to ground, + to ground, if the schematic doesn't have one. Check against the ${model} datasheet.`);
        break;
      }
      case 'XFMR': {
        // Pins 0.187" apart don't sit on 0.1" stripboard holes: it's wired to pads.
        for (const pin of ['1', '2', '3', '4', '5', '6']) if ((ex.nets.get(net(p, pin))?.length ?? 0) > 1) role(net(p, pin), `${ref} ${pin}`);
        notes.push(`${ref} (${p.props?.model ?? 'TY-141P'}) is wired to pads: its pins are 0.187" apart, which doesn't fit stripboard holes (or bend its pins to fit and mount it on the board).`);
        break;
      }
      case 'BUF': errors.push(`${ref} is an ideal unity buffer: replace it with a real buffer stage (Blocks ▾) to lay it out.`); break;
      default: break; // GND, LABEL, PROBE: no part on the board
    }
  }

  if (bigPlain.length) {
    const one = bigPlain.length === 1;
    notes.push(`${bigPlain.join(', ')} ${one ? 'is' : 'are'} over 1 µF but not marked polarised, so ${one ? "it's" : "they're"} laid out as non-polarised, with no + lead. If ${one ? "it's an electrolytic" : 'any are electrolytics'}, tick Polarised in ${one ? 'its' : 'their'} Properties.`);
  }

  // Op-amps: drawn as packages they keep their pins; triangles share dual packages in pairs (single-op-amp
  // models get a package each). Supply pins the schematic leaves implied go to the main supply and ground.
  const triangles = opAmps.filter(p => opAmpView(p) === 'triangle');
  for (const p of opAmps.filter(q => opAmpView(q) !== 'triangle')) {
    const model = p.props?.model ?? 'ideal';
    items.push({ id: p.id, ref: refOf(p), kind: 'OA', shape: 'dip8', value: model === 'ideal' ? 'op-amp' : model,
      pins: Array.from({ length: 8 }, (_, i) => ({ net: ex.pinNet.has(`${p.id}:${i + 1}`) ? net(p, String(i + 1)) : own(p.id, String(i + 1)), label: String(i + 1) })) });
  }
  const byModel = new Map<string, SchPart[]>();
  for (const p of triangles) byModel.set(p.props?.model ?? 'ideal', [...(byModel.get(p.props?.model ?? 'ideal') ?? []), p]);
  for (const [model, list] of byModel) {
    list.sort((a, b) => refOf(a).localeCompare(refOf(b), undefined, { numeric: true }));
    const single = opAmpModel(model).pkg === 'single';
    for (let i = 0; i < list.length; i += single ? 1 : 2) {
      const a = list[i], b = single ? undefined : list[i + 1], id = `pkg:${a.id}`;
      const pins: SpecPin[] = Array.from({ length: 8 }, (_, k) => ({ net: own(id, String(k + 1)), label: String(k + 1) }));
      const set = (pin: number, n: string) => { pins[pin - 1].net = n; };
      set(4, GND);
      if (single) { set(2, net(a, '-')); set(3, net(a, '+')); set(6, net(a, 'out')); set(7, vPlus); }
      else {
        set(1, net(a, 'out')); set(2, net(a, '-')); set(3, net(a, '+')); set(8, vPlus);
        if (b) { set(7, net(b, 'out')); set(6, net(b, '-')); set(5, net(b, '+')); }
        else notes.push(`${refOf(a)}: the second op-amp in its package is unused (pins 5–7 are left unconnected).`);
      }
      const ref = b ? `${refOf(a)}/${refOf(b)}` : refOf(a);
      const value = model === 'ideal' ? (single ? 'op-amp' : 'dual op-amp') : model;
      items.push({ id, ref, kind: 'OA', shape: 'dip8', value, pins });
      if (model === 'ideal') notes.push(`${ref}: the schematic's op-amp is ideal; use any ${single ? 'single' : 'dual'} op-amp (e.g. ${single ? 'TL071' : 'TL072, JRC4558'}).`);
    }
  }
  if (triangles.length) notes.push(`Op-amp supply pins (8 or 7 to ${vPlus === '9V' ? '9V' : roles.get(vPlus)?.[0] ?? vPlus}, 4 to ground) are implied in the schematic and wired on the board.`);

  for (const it of items) for (const pin of it.pins) use(pin.net);
  const flow = signalFlow(doc, ex);
  for (const it of items) {
    const fs = it.pins.map(p => flow.get(p.net)).filter((f): f is number => f !== undefined);
    if (fs.length) it.flow = fs.reduce((a, b) => a + b, 0) / fs.length;
  }
  // A pad for every net that reaches an off-board part and something on the board; ground and the main
  // supply always get one (power, and the jacks' sleeves). Pads at the input end of the circuit go on the
  // left, those at the output end on the right.
  if (onBoard.has(GND)) role(GND, GROUND_LABEL);
  for (const [n, rs] of roles) {
    const label = padLabel(n === GND ? [GROUND_LABEL, ...rs.filter(r => r !== GROUND_LABEL)] : rs);
    if (onBoard.has(n)) {
      const f = flow.get(n);
      const side = rs.includes('Input') ? 'left' : rs.includes('Output') ? 'right' : f === undefined ? undefined : f < 0.35 ? 'left' : f > 0.65 ? 'right' : undefined;
      items.push({ id: `pad:${n}`, ref: label, kind: 'PAD', shape: 'pad', value: '', pins: [{ net: n }], ...(side ? { side } : {}), ...(f !== undefined ? { flow: f } : {}) });
    } else if (rs.length > 1) offBoard.push(rs.join(' → '));
  }
  return { items, offBoard, notes, warnings, errors, ...(onBoard.has(GND) ? { ground: GND } : {}), ...(onBoard.has(vPlus) ? { supply: vPlus } : {}) };
}

/**
 * How far along the signal path each net is: steps (through parts, off-board ones included) from the
 * input, against steps to the output, as 0 at the input to 1 at the output. Ground and supply nets are
 * left out (everything is next to them).
 */
function signalFlow(doc: Schematic, ex: Extraction): Map<string, number> {
  const rails = new Set<string>([GND]);
  const byPart = new Map<string, string[]>();
  for (const [key, n] of ex.pinNet) {
    const id = key.slice(0, key.lastIndexOf(':'));
    byPart.set(id, [...(byPart.get(id) ?? []), n]);
  }
  for (const p of doc.parts) if (p.kind === 'SUPPLY') for (const n of byPart.get(p.id) ?? []) rails.add(n);
  const adj = new Map<string, Set<string>>();
  for (const p of doc.parts) {
    if (['GND', 'SUPPLY', 'LABEL', 'PROBE', 'IN', 'OUT'].includes(p.kind)) continue;
    const ns = [...new Set(byPart.get(p.id) ?? [])].filter(n => !rails.has(n));
    for (const a of ns) for (const b of ns) if (a !== b) { if (!adj.has(a)) adj.set(a, new Set()); adj.get(a)!.add(b); }
  }
  const from = (kind: string): Map<string, number> => {
    const d = new Map<string, number>(), queue: string[] = [];
    for (const p of doc.parts) if (p.kind === kind) for (const n of byPart.get(p.id) ?? []) if (!d.has(n)) { d.set(n, 0); queue.push(n); }
    for (let q = 0; q < queue.length; q++) for (const m of adj.get(queue[q]) ?? []) if (!d.has(m)) { d.set(m, d.get(queue[q])! + 1); queue.push(m); }
    return d;
  };
  const dIn = from('IN'), dOut = from('OUT'), out = new Map<string, number>();
  for (const n of new Set([...dIn.keys(), ...dOut.keys()])) {
    const a = dIn.get(n), b = dOut.get(n);
    out.set(n, a === undefined ? 1 : b === undefined ? 0 : a + b ? a / (a + b) : 0.5);
  }
  return out;
}

/** The spec with resistors and diodes standing upright (leads in neighbouring holes allowed): smaller boards. */
export function standUpright(spec: BoardSpec): BoardSpec {
  return { ...spec, items: spec.items.map(it => (it.shape === 'axial' && (it.kind === 'R' || it.kind === 'D') ? { ...it, shape: 'standing' as const } : it)) };
}

/** "Tone 1", "Tone 2" → "Tone 1 & 2"; different controls joined with commas. */
export function padLabel(roles: string[]): string {
  const groups = new Map<string, string[]>();
  for (const r of roles) {
    const m = /^(.*) (\w+)$/.exec(r);
    const [name, lug] = m && /^(\d|A|B|common)$/.test(m[2]) ? [m[1], m[2]] : [r, ''];
    groups.set(name, [...(groups.get(name) ?? []), lug]);
  }
  return [...groups].map(([name, lugs]) => (lugs.some(Boolean) ? `${name} ${lugs.filter(Boolean).join(' & ')}` : name)).join(', ');
}
