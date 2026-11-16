// What the library says about each kind of effect, and the little EQ curve on a pedal's card.

/** What each kind of effect is for, in plain words. */
export const KIND: Record<string, string> = {
  Overdrive: 'Like an amp turned up: warm, and it answers to how hard you play.',
  Distortion: 'Thicker and more saturated: sustain and bite at any volume.',
  Fuzz: 'Woolly, buzzy and a little unruly.',
  Preamp: 'Shapes and pushes your tone before anything else does.',
  EQ: 'Cuts and boosts the parts of your tone you choose.',
  Boost: 'More of what you already have, to push the amp harder.',
  Compressor: 'Evens out your playing: more sustain, a tighter attack.',
  Modulation: 'Movement: wobble, shimmer and pulse.',
  Tremolo: 'wooWOOwooWOOwooWOO.',
  Delay: 'Echoes of what you just played.',
  Reverb: 'The sound of a room around your guitar.',
};
/**
 * The kinds that get an EQ curve (and so the comparison): the ones whose character is how they shape tone.
 * A compressor or a tremolo works on dynamics or time, which a curve says nothing about.
 */
export const hasCurve = (kind: string): boolean => /overdrive|distortion|fuzz|preamp|\beq\b|equali[sz]er/i.test(kind);

/** How many dB below a pedal's own peak the little curve reaches: the same for every pedal, so shapes compare. */
const SPAN = 24;
/** A response relative to its loudest frequency: its shape, not how loud it is. */
export function shape(mag: number[]): number[] {
  const peak = Math.max(...mag);
  return mag.map(m => m - peak);
}
/**
 * A shape as a small picture: its frequencies left to right on a log scale from 20 Hz to 20 kHz, with
 * marks at 100 Hz, 1 kHz and 10 kHz. Where it falls further than the picture reaches it runs out of the
 * bottom of the frame, rather than lying along it as if it levelled off there.
 */
export function spark(curve: number[]): string {
  const W = 200, H = 50, pad = 4;
  const pts = curve.map((m, i) => `${(i / (curve.length - 1) * W).toFixed(1)} ${(pad + Math.min(3, -m / SPAN) * (H - 2 * pad)).toFixed(1)}`);
  const marks = [100, 1000, 10000].map(f => Math.log(f / 20) / Math.log(1000) * W)
    .map(x => `<line x1="${x.toFixed(1)}" x2="${x.toFixed(1)}" y1="0" y2="${H}"/>`).join('');
  const low = H * 4;   // below the frame, so the shading's own edge is never seen
  return `<svg class="curve" viewBox="0 0 ${W} ${H}" preserveAspectRatio="none" role="img" aria-label="EQ curve, knobs at noon">${marks}` +
    `<path class="under" d="M0 ${low} L${pts.join(' L')} L${W} ${low} Z"/><path d="M${pts.join(' L')}"/></svg>` +
    '<div class="axis"><span>bass</span><span>mids</span><span>treble</span></div>';
}
