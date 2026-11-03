// The Builder's Veroboard section: generate a stripboard layout for the schematic (several seeds in
// parallel workers, the best verified one kept), show it, list the cuts, links and pinouts, and download it.
import { download } from '../ui/download';
import type { Extraction } from '../schematic/extract';
import type { Schematic } from '../schematic/types';
import type { GenerateResult } from '../vero/generate';
import { cutList, veroSvg } from '../vero/render';
import { boardSpec, standUpright, type BoardSpec } from '../vero/spec';
import type { VeroMessage, VeroRequest } from '../vero/vero.worker';
import VeroWorker from '../vero/vero.worker?worker&inline';
import { safeFileName, svgToPng } from './files';

export interface VeroContext { doc: Schematic; ex: Extraction; name: string }
export interface VeroPanel { invalidate(): void; reset(): void }

const $ = <T extends HTMLElement = HTMLElement>(s: string) => document.querySelector<T>(s)!;
const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
/** Seeds tried at once, and rounds of them before giving up on a verified layout. */
const LANES = Math.max(2, Math.min(4, (navigator.hardwareConcurrency || 4) - 1)), ROUNDS = 3;

export function initVeroPanel(ctx: () => VeroContext): VeroPanel {
  let res: { spec: BoardSpec; r: GenerateResult; name: string } | null = null, stale = false, seed = 1, busy = false;
  const workers = new Set<Worker>();
  const msg = (h: string) => { $('#vMsg').innerHTML = h; };

  function stop(): void {
    for (const w of workers) w.terminate();
    workers.clear();
    busy = false;
    $('#vProg').hidden = true;
    $<HTMLButtonElement>('#vGen').disabled = false;
    $<HTMLButtonElement>('#vAgain').disabled = false;
  }

  /** One layout per seed, in parallel; resolves with each result (or null if a worker failed). */
  function round(spec: BoardSpec, seeds: number[], effort: number, onProgress: (f: number) => void): Promise<(GenerateResult | null)[]> {
    const frac = seeds.map(() => 0);
    return Promise.all(seeds.map((s, k) => new Promise<GenerateResult | null>(resolve => {
      const w = new VeroWorker();
      workers.add(w);
      w.onmessage = (e: MessageEvent<VeroMessage>) => {
        const m = e.data;
        if (m.type === 'progress') { frac[k] = m.fraction; onProgress(frac.reduce((a, b) => a + b, 0) / seeds.length); return; }
        w.terminate(); workers.delete(w);
        resolve(m.type === 'done' ? m.result : null);
      };
      w.postMessage({ spec, seed: s, effort } satisfies VeroRequest);
    })));
  }

  async function generate(): Promise<void> {
    if (busy) return;
    const c = ctx(), plain = boardSpec(c.doc, c.ex);
    const spec = $<HTMLInputElement>('#vUpright').checked ? standUpright(plain) : plain, effort = +$<HTMLSelectElement>('#vEffort').value || 1;
    if (spec.errors.length) { msg(`<span class="warnc">${spec.errors.map(esc).join(' ')}</span>`); return; }
    if (!spec.items.some(it => it.shape !== 'pad')) { msg('There are no parts to put on a board.'); return; }
    busy = true;
    $<HTMLButtonElement>('#vGen').disabled = true; $<HTMLButtonElement>('#vAgain').disabled = true;
    const prog = $<HTMLProgressElement>('#vProg');
    prog.hidden = false; prog.value = 0;
    const t0 = performance.now();
    let best: GenerateResult | null = null;
    try {
      for (let k = 0; k < ROUNDS && !(best?.check.ok); k++) {
        msg(k ? 'No verified layout yet: trying more…' : 'Placing parts and routing links…');
        const seeds = Array.from({ length: LANES }, () => seed++);
        const got = await round(spec, seeds, effort, f => { prog.value = (k + f) / ROUNDS; });
        if (!busy) return; // stopped
        for (const r of got) if (r && (!best || rank(r) < rank(best))) best = r;
      }
    } finally {
      stop();
    }
    if (!best) { msg('<span class="warnc">The layout generator failed.</span>'); return; }
    res = { spec, r: best, name: c.name }; stale = false;
    draw((performance.now() - t0) / 1000);
  }
  // Verified first, then the generator's own score (size, links, cuts).
  const rank = (r: GenerateResult) => (r.check.ok ? 0 : 1e9) + r.cost;

  function draw(seconds?: number): void {
    $('#vAgain').hidden = !res;
    $('#vDownloads').hidden = !res;
    if (!res) { $('#vView').innerHTML = ''; $('#vInfo').innerHTML = ''; return; }
    const { spec, r } = res, b = r.board, cutsOnly = $<HTMLInputElement>('#vCutsOnly').checked;
    $('#vView').innerHTML = veroSvg(spec, b, { parts: !cutsOnly }).svg;
    const { cuts, links } = cutList(b);
    const mm = (n: number) => Math.round(n * 2.54);
    const check = r.check.ok
      ? `<p class="vero-ok">✓ Verified: the copper, cuts and links make exactly the schematic's connections (${r.check.nets} nets), with no shorts.</p>`
      : `<p class="vero-bad">✕ Not verified, so don't build this one: ${r.check.problems.map(esc).join(' ')} Try another layout${b.cols > 23 || b.rows > 23 ? '; this circuit may need a bigger board' : ''}.</p>`;
    const pinouts = spec.items.filter(it => it.pinout).map(it => `<li>${esc(it.pinout!)}</li>`).join('');
    const chips = spec.items.filter(it => it.shape === 'dip8').map(it => `<li>${esc(it.ref)} ${esc(it.value)}: pin 1 at the notch, numbered on the board</li>`).join('');
    const list = (title: string, xs: string[]) => (xs.length ? `<h3>${title}</h3><ul>${xs.map(x => `<li>${esc(x)}</li>`).join('')}</ul>` : '');
    $('#vInfo').innerHTML = check
      + `<p>${b.cols} × ${b.rows} holes (about ${mm(b.cols)} × ${mm(b.rows)} mm), ${b.cuts.length} cut${b.cuts.length === 1 ? '' : 's'}, ${b.links.length} link${b.links.length === 1 ? '' : 's'}${seconds ? ` · found in ${seconds.toFixed(1)} s` : ''}.`
      + `${b.cols > 23 || b.rows > 23 ? ' <span class="warnc">Bigger than 23 × 23.</span>' : ''}</p>`
      + `<p class="hint">Seen from the component side, strips left to right; holes are named by row letter and column number. Turned over to cut, the columns run the other way.</p>`
      + `<div class="vero-lists">`
      + `<div><h3>Cuts</h3><p>${cuts.join(', ') || 'None'}</p><h3>Links</h3><p>${links.join(', ') || 'None'}</p></div>`
      + `<div>${pinouts || chips ? `<h3>Pinouts to check</h3><ul>${pinouts}${chips}</ul>` : ''}${list('Off-board wiring', spec.offBoard)}${list('Notes', spec.notes)}${list('Warnings', spec.warnings)}</div>`
      + `</div>`;
    msg(stale ? '<span class="warnc">The schematic has changed: generate the layout again.</span>' : '');
  }

  // The layout options are remembered (where the browser allows it).
  const KEY = 'pedal-filter-lab.vero';
  try {
    const saved = JSON.parse(localStorage.getItem(KEY) ?? '{}') as { upright?: boolean; effort?: string };
    $<HTMLInputElement>('#vUpright').checked = !!saved.upright;
    if (saved.effort) $<HTMLSelectElement>('#vEffort').value = saved.effort;
  } catch { /* storage blocked: defaults */ }
  const remember = () => {
    try { localStorage.setItem(KEY, JSON.stringify({ upright: $<HTMLInputElement>('#vUpright').checked, effort: $<HTMLSelectElement>('#vEffort').value })); } catch { /* not kept */ }
  };
  $('#vUpright').addEventListener('change', remember);
  $('#vEffort').addEventListener('change', remember);

  $('#vGen').addEventListener('click', () => { void generate(); });
  $('#vAgain').addEventListener('click', () => { void generate(); });
  $('#vCutsOnly').addEventListener('change', () => draw());
  $('#vSvg').addEventListener('click', () => {
    if (!res) return;
    // True size: 0.1" between holes when printed at 100 %.
    const d = veroSvg(res.spec, res.r.board, { parts: !$<HTMLInputElement>('#vCutsOnly').checked });
    const svg = d.svg.replace(`width="${d.width}" height="${d.height}"`, `width="${d.widthMm.toFixed(2)}mm" height="${d.heightMm.toFixed(2)}mm"`);
    download(`${safeFileName(res.name)}-veroboard.svg`, svg, 'image/svg+xml');
  });
  $('#vPng').addEventListener('click', async () => {
    if (!res) return;
    const d = veroSvg(res.spec, res.r.board, { parts: !$<HTMLInputElement>('#vCutsOnly').checked });
    download(`${safeFileName(res.name)}-veroboard.png`, await svgToPng(d.svg, d.width * 2, d.height * 2));
  });

  return {
    invalidate: () => { if (res && !stale) { stale = true; msg('<span class="warnc">The schematic has changed: generate the layout again.</span>'); } },
    reset: () => { stop(); res = null; stale = false; draw(); msg('Lays the schematic out on stripboard and checks every connection against it.'); },
  };
}
