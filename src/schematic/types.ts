// Schematic document format, shared by the Playground and the Pedal Builder (saved as JSON).
// Coordinates are SVG user units on a 10-unit grid; pins land on grid points.
import type { TaperKey } from '../core/pots';

export type PartKind =
  | 'R' | 'C' | 'L' | 'POT' | 'RHEO' | 'D' | 'LED' | 'NPN' | 'PNP' | 'NJF' | 'PJF' | 'NMOS' | 'PMOS' | 'SW' | 'SPDT' | 'ONOFFON' | 'OA' | 'BUF' | 'PUMP' | 'XFMR'
  | 'GND' | 'SUPPLY' | 'LABEL' | 'IN' | 'OUT' | 'PROBE';

/** Rotation in degrees, clockwise on screen. */
export type Rot = 0 | 90 | 180 | 270;
export type LabelSide = 't' | 'b' | 'l' | 'r';

export interface PartProps {
  /** Pot taper. */
  taper?: TaperKey;
  /** Pot rotation 0..1 (wiper travels from pin 1 to pin 3, or 3 to 1 when reversed). */
  turn?: number;
  /** Op-amp, diode or transistor model key. */
  model?: string;
  /** SPST state. */
  closed?: boolean;
  /** SPDT position (on-off-on switches also have a centre 'off'). */
  pos?: 'a' | 'b' | 'off';
  /** Pots and switches: the knob's name on the front panel and schematic (e.g. "Drive"). */
  knob?: string;
  /** Net name for LABEL and SUPPLY parts (e.g. "VREF", "9V"). */
  name?: string;
  /** Pots: lugs 1 and 3 swapped (variable resistor: lugs 2+3), so turning up moves the other way. */
  /** Capacitor: polarised (electrolytic); pin 1 is +. */
  polar?: boolean;
  reverse?: boolean;
  /** Pots: an internal trimpot, set once inside the box, so it has no knob on the front panel. */
  trim?: boolean;
  /** Builder: offer this part (value, and rotation for pots) in the Sweep menu. */
  sweep?: boolean;
  /**
   * Gang name ("A", "B"…): pots and variable resistors on one shaft (a dual-gang pot) turn together;
   * switches of one kind linked as the poles of one switch (two SPDTs make a DPDT) flip together.
   */
  gang?: string;
  /** Op-amps: input bias current (A) instead of the model's typical value (for a particular or unknown chip). */
  ib?: number;
  /** Op-amps and charge pumps: "all" draws the 8-pin package with every pin, supplies included (LM386: always). */
  pins?: 'all';
  /** Germanium transistors: this part's measured gain (hFE), instead of the type's typical one. */
  hfe?: number;
  /** Germanium transistors: this part's measured leakage (Iceo, A), instead of the type's typical one. */
  leak?: number;
  /** Charge pumps: a doubler (about 2 × V+) rather than an inverter (−V+). */
  doubler?: boolean;
}

export interface SchPart {
  /** Unique within the schematic. */
  id: string;
  kind: PartKind;
  /** Reference designator shown on the drawing (e.g. "R1"); the Playground also uses it as the value key. */
  ref?: string;
  x: number;
  y: number;
  rot: Rot;
  /** Flip across the part's own horizontal axis before rotating (e.g. op-amp with + on top). */
  mirror?: boolean;
  /** Ω, F, H, or V (SUPPLY). */
  value?: number;
  props?: PartProps;
  /** Where to put the ref/value text; defaults depend on orientation. */
  labelSide?: LabelSide;
}

export interface SchWire { id: string; pts: [number, number][] }
export interface SchNote {
  id: string; x: number; y: number; text: string; anchor?: 'start' | 'middle' | 'end';
  /** Wrap the text to this width (drawing units); unset: one line per line of text. */
  width?: number;
}

export interface Schematic {
  version: 1;
  parts: SchPart[];
  wires: SchWire[];
  notes?: SchNote[];
}
