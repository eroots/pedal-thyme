// Source and load models: a Thevenin source of (Rs + sLs) with optional shunt cable capacitance,
// and a load of RL ∥ CL.
import { Cx, cx, ONE } from './complex';
import type { Zterm } from './types';

export interface SourceTerm { on: boolean; preset: string; R: number; L: number; C: number }
export interface LoadTerm { on: boolean; preset: string; R: number; C: number }
export interface Term { src: SourceTerm; load: LoadTerm }

/** Termination at complex frequency s: open-circuit source gain g plus the Zterm impedances. */
export interface TermAt extends Zterm { g: Cx }

export function termAt(term: Term | null | undefined, s: Cx): TermAt {
  const out: TermAt = { g: ONE, zs: null, zl: null };
  if (!term) return out;
  const src = term.src, ld = term.load;
  if (src && src.on) {
    let zser = cx(src.R || 0).add(s.scale(src.L || 0));
    if (zser.abs() < 1e-9) zser = cx(1e-9);
    if (src.C > 0) {
      const yc = s.scale(src.C);
      out.g = ONE.div(ONE.add(yc.mul(zser)));
      out.zs = zser.mul(out.g); // zser ∥ 1/(sC)
    } else out.zs = zser;
  }
  if (ld && ld.on) {
    const y = (ld.R > 0 ? cx(1 / ld.R) : cx(0)).add(s.scale(ld.C || 0));
    if (y.abs() > 0) out.zl = ONE.div(y);
  }
  return out;
}

export const termActive = (term: Term | null | undefined): term is Term =>
  !!(term && ((term.src && term.src.on) || (term.load && term.load.on)));

/** What drives a circuit and what it drives: typical sources (guitar, a previous stage) and loads. */
export interface SourcePreset { label: string; R?: number; L?: number; C?: number }
export const SRC_PRESETS: Record<string, SourcePreset> = {
  buffer: { label: 'Op-amp / buffer output (100 Ω)', R: 100, L: 0, C: 0 },
  stage: { label: 'Previous pedal stage (10 kΩ)', R: 10e3, L: 0, C: 0 },
  tube: { label: 'Tube gain stage (≈38 kΩ)', R: 38e3, L: 0, C: 0 },
  single: { label: 'Single-coil pickup + cable (6 kΩ, 2.5 H, 470 pF)', R: 6e3, L: 2.5, C: 470e-12 },
  humbucker: { label: 'Humbucker + cable (8 kΩ, 4 H, 470 pF)', R: 8e3, L: 4, C: 470e-12 },
  custom: { label: 'Custom' },
};
export const LOAD_PRESETS: Record<string, SourcePreset> = {
  pedal: { label: 'Pedal input (1 MΩ)', R: 1e6, C: 0 },
  amp: { label: 'Amp input + cable (1 MΩ ∥ 470 pF)', R: 1e6, C: 470e-12 },
  stage100: { label: 'Next stage (100 kΩ)', R: 100e3, C: 0 },
  stage10: { label: 'Low-impedance stage (10 kΩ)', R: 10e3, C: 0 },
  custom: { label: 'Custom' },
};
