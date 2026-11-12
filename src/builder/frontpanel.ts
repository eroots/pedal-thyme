// Front panel: a knob for every pot and a toggle for every switch in the Builder document.
// Knobs: drag up/down, scroll, or use the arrow keys when focused. Changes preview live and are
// committed to history when the gesture ends.
import { clamp, fmtEng } from '../core/units';
import type { SchPart, Schematic } from '../schematic/types';
import { gangOf, updatePart } from './doc';
import { controlsOf, knobName } from './sim';

const esc = (s: unknown): string =>
  String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]!));
const SWEEP = 270; // degrees of knob travel
const angle = (turn: number) => -SWEEP / 2 + SWEEP * turn;
const polar = (deg: number, r: number): [number, number] => {
  const a = (deg - 90) * Math.PI / 180;
  return [r * Math.cos(a), r * Math.sin(a)];
};
const arc = (from: number, to: number, r: number) => {
  const [x0, y0] = polar(from, r), [x1, y1] = polar(to, r);
  return `M ${x0.toFixed(2)} ${y0.toFixed(2)} A ${r} ${r} 0 ${to - from > 180 ? 1 : 0} 1 ${x1.toFixed(2)} ${y1.toFixed(2)}`;
};

/**
 * How many knobs go in each row, as on a pedal's face: up to three in a row, four as two by two, five as
 * three over two, six as three over three, then rows of up to four, as even as they'll go.
 */
export function knobRows(n: number): number[] {
  if (n <= 3) return n ? [n] : [];
  if (n === 4) return [2, 2];
  const count = n <= 6 ? 2 : Math.ceil(n / 4);
  return Array.from({ length: count }, (_, r) => Math.floor(n / count) + (r < n % count ? 1 : 0));
}

export interface FrontPanel { sync(doc: Schematic): void }

/** Where the knobs read and write the document (the Editor, or a pedal on the Pedalboard). */
export interface DocHost {
  readonly doc: Schematic;
  /** Live change while dragging (not recorded). */
  preview(doc: Schematic): void;
  /** Recorded change (one undo step). */
  commit(doc: Schematic): void;
}

export function initFrontPanel(root: HTMLElement, editor: DocHost): FrontPanel {
  let signature = '';

  const knobInfo = (p: SchPart) => `${((p.props?.turn ?? 0.5) * 10).toFixed(1)} · ${fmtEng(p.value, 'Ω')} ${p.props?.taper ?? 'B'}`;
  const switchInfo = (p: SchPart) => (p.kind === 'SW' ? (p.props?.closed ? 'On' : 'Off') : p.props?.pos === 'b' ? 'B' : p.props?.pos === 'off' ? 'Off' : 'A');

  function build(doc: Schematic): void {
    // A gang of pots is one knob (it turns them all); a linked switch is one toggle. Trimpots are inside
    // the box, so they have no knob.
    const all = controlsOf(doc).filter((p, i, all) => !p.props?.gang || all.findIndex(q => q.props?.gang === p.props!.gang) === i);
    const controls = all.filter(p => !p.props?.trim);
    if (!controls.length) {
      root.innerHTML = all.length
        ? '<p class="hint">Only trimpots here: set them with Rotation in Properties.</p>'
        : '<p class="hint">Pots and switches in your circuit appear here as knobs and toggles.</p>';
      return;
    }
    // Knobs in rows as on a pedal's face, switches in a section of their own below.
    const isPot = (p: SchPart) => p.kind === 'POT' || p.kind === 'RHEO';
    const pots = controls.filter(isPot), switches = controls.filter(p => !isPot(p));
    let at = 0;
    const rows = knobRows(pots.length).map(n => pots.slice(at, at += n));
    if (switches.length) rows.push(switches);
    root.innerHTML = `<div class="knobs">${rows.map((row, r) => `<div class="knob-row${switches.length && r === rows.length - 1 ? ' switches' : ''}">${row.map(p => isPot(p)
      ? `<div class="knob" data-id="${esc(p.id)}">
          <svg class="dial" viewBox="-22 -22 44 44" tabindex="0" role="slider" aria-label="${esc(knobName(doc, p) || 'Pot')}" aria-valuemin="0" aria-valuemax="10">
            <path class="dial-track" d="${arc(-SWEEP / 2, SWEEP / 2, 18)}"/>
            <path class="dial-value" d=""/>
            <circle class="dial-body" r="13"/>
            <line class="dial-ptr" x1="0" y1="-4" x2="0" y2="-12"/>
          </svg>
          <div class="kname">${esc(knobName(doc, p))}</div><div class="kval"></div>
        </div>`
      : `<div class="knob switch" data-id="${esc(p.id)}">
          <button class="toggle" aria-label="${esc(knobName(doc, p) || 'Switch')}"></button>
          <div class="kname">${esc(knobName(doc, p))}</div><div class="kval"></div>
        </div>`).join('')}</div>`).join('')}</div>`;
    refresh(doc);
  }

  function refresh(doc: Schematic): void {
    for (const el of root.querySelectorAll<HTMLElement>('.knob')) {
      const p = doc.parts.find(q => q.id === el.dataset.id);
      if (!p) continue;
      if (el.classList.contains('switch')) {
        const on = p.kind === 'SW' ? !!p.props?.closed : p.props?.pos === 'a' || (p.kind === 'SPDT' && p.props?.pos !== 'b');
        const btn = el.querySelector<HTMLButtonElement>('.toggle')!;
        btn.classList.toggle('on', on);
        btn.textContent = switchInfo(p);
        // Poles: two linked SPDTs are a DPDT, three a 3PDT …
        const poles = gangOf(doc, p.id).length, np = poles > 1 ? (poles === 2 ? 'D' : String(poles)) : '';
        el.querySelector('.kval')!.textContent = p.kind === 'SW' ? (np ? `${np}PST` : 'on-off') : p.kind === 'SPDT' ? (np ? `${np}PDT` : 'on-on') : (np ? `${np}PDT on-off-on` : 'on-off-on');
        continue;
      }
      const turn = p.props?.turn ?? 0.5, a = angle(turn);
      el.querySelector('.dial-ptr')!.setAttribute('transform', `rotate(${a.toFixed(1)})`);
      el.querySelector('.dial-value')!.setAttribute('d', turn > 0.001 ? arc(-SWEEP / 2, a, 18) : '');
      const svg = el.querySelector('svg')!;
      svg.setAttribute('aria-valuenow', (turn * 10).toFixed(1));
      el.querySelector('.kval')!.textContent = knobInfo(p);
    }
  }

  /** Rebuild when the set of controls changes; otherwise just update dials and labels. */
  function sync(doc: Schematic): void {
    const sig = controlsOf(doc).map(p => `${p.id}:${p.kind}:${p.ref}:${p.props?.gang ?? ''}:${p.props?.knob ?? ''}:${p.props?.trim ? 't' : ''}`).join('|');
    if (sig !== signature) { signature = sig; build(doc); } else refresh(doc);
  }

  const setTurn = (id: string, turn: number, commit: boolean) => {
    const next = updatePart(editor.doc, id, { props: { turn: clamp(turn, 0, 1) } });
    if (commit) editor.commit(next); else editor.preview(next);
  };
  const turnOf = (id: string) => editor.doc.parts.find(p => p.id === id)?.props?.turn ?? 0.5;

  // Drag a knob vertically: 150 px for the full travel (Shift for fine control).
  let drag: { id: string; y: number; turn: number } | null = null;
  root.addEventListener('pointerdown', e => {
    const dial = (e.target as Element).closest<SVGSVGElement>('.dial');
    if (!dial) return;
    const id = dial.closest<HTMLElement>('.knob')!.dataset.id!;
    drag = { id, y: e.clientY, turn: turnOf(id) };
    try { dial.setPointerCapture(e.pointerId); } catch { /* pointer already gone */ }
    e.preventDefault();
  });
  root.addEventListener('pointermove', e => {
    if (!drag) return;
    setTurn(drag.id, drag.turn + (drag.y - e.clientY) / (e.shiftKey ? 600 : 150), false);
  });
  root.addEventListener('pointerup', () => { if (drag) { drag = null; editor.commit(editor.doc); } });
  root.addEventListener('wheel', e => {
    const dial = (e.target as Element).closest<SVGSVGElement>('.dial');
    if (!dial) return;
    e.preventDefault();
    const id = dial.closest<HTMLElement>('.knob')!.dataset.id!;
    setTurn(id, turnOf(id) + (e.deltaY < 0 ? 0.05 : -0.05), true);
  }, { passive: false });
  root.addEventListener('keydown', e => {
    const dial = (e.target as Element).closest<SVGSVGElement>('.dial');
    if (!dial) return;
    const id = dial.closest<HTMLElement>('.knob')!.dataset.id!, step = e.shiftKey ? 0.01 : 0.05;
    const d = e.key === 'ArrowUp' || e.key === 'ArrowRight' ? step : e.key === 'ArrowDown' || e.key === 'ArrowLeft' ? -step : 0;
    if (e.key === 'Home') setTurn(id, 0, true);
    else if (e.key === 'End') setTurn(id, 1, true);
    else if (d) { e.preventDefault(); setTurn(id, turnOf(id) + d, true); }
  });
  root.addEventListener('click', e => {
    const btn = (e.target as Element).closest<HTMLButtonElement>('.toggle');
    if (!btn) return;
    const id = btn.closest<HTMLElement>('.knob')!.dataset.id!, p = editor.doc.parts.find(q => q.id === id);
    if (!p) return;
    // Click cycles through the positions (on-off-on: A → off → B → A).
    const next = p.kind === 'ONOFFON' ? ({ a: 'off', off: 'b', b: 'a' } as const)[p.props?.pos ?? 'a'] : p.props?.pos === 'b' ? 'a' : 'b';
    editor.commit(updatePart(editor.doc, id, { props: p.kind === 'SW' ? { closed: !p.props?.closed } : { pos: next } }));
  });

  return { sync };
}
