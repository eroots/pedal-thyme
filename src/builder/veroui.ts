// The Builder's Veroboard section: generate stripboard layouts for the schematic (several seeds in
// parallel workers, each keeping a different measure of size small), offer the best three verified ones to
// choose from, show the chosen one with its cuts and links beside it, list the cuts, links and pinouts, and
// download it.
import { download } from '../ui/download';
import type { Extraction } from '../schematic/extract';
import type { Schematic } from '../schematic/types';
import { chooseLayouts, layoutKey, type Choice } from '../vero/choose';
import { PROFILES, type GenerateResult, type Profile } from '../vero/generate';
import { cutList, veroSheet, veroSvg } from '../vero/render';
import { boardSpec, standUpright, type BoardSpec } from '../vero/spec';
import type { VeroMessage, VeroRequest } from '../vero/vero.worker';
import VeroWorker from '../vero/vero.worker?worker&inline';
import { safeFileName, svgToPng } from './files';

export interface VeroContext { doc: Schematic; ex: Extraction; name: string }
export interface VeroPanel { invalidate(): void; reset(): void }

const $ = <T extends HTMLElement = HTMLElement>(s: string) => document.querySelector<T>(s)!;
const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
/** Seeds tried at once, and rounds of them at most (fewer once there are enough verified layouts). */
const LANES = Math.max(2, Math.min(PROFILES.length * 2, (navigator.hardwareConcurrency || 4) - 1)), ROUNDS = 3;
/** Layouts offered to choose from. */
const CHOICES = 3;

export function initVeroPanel(ctx: () => VeroContext): VeroPanel {
  let res: { spec: BoardSpec; choices: Choice[]; pick: number; name: string } | null = null, stale = false, seed = 1, busy = false;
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

  /** One layout per seed (with its profile), in parallel; resolves with each result (or null if a worker failed). */
  function round(spec: BoardSpec, seeds: number[], profiles: Profile[], effort: number, onProgress: (f: number) => void): Promise<(GenerateResult | null)[]> {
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
      w.postMessage({ spec, seed: s, effort, profile: profiles[k] } satisfies VeroRequest);
    })));
  }

  /** `more`: keep the layouts already found (same schematic and options) among the choices. */
  async function generate(more = false): Promise<void> {
    if (busy) return;
    const c = ctx(), plain = boardSpec(c.doc, c.ex);
    const spec = $<HTMLInputElement>('#vUpright').checked ? standUpright(plain) : plain;
    // A thorough search tries more arrangements (more seeds, each searched longer): seeds help more than time.
    const thorough = $<HTMLSelectElement>('#vEffort').value === '4', effort = thorough ? 2 : 1;
    if (spec.errors.length) { msg(`<span class="warnc">${spec.errors.map(esc).join(' ')}</span>`); return; }
    if (!spec.items.some(it => it.shape !== 'pad')) { msg('There are no parts to put on a board.'); return; }
    busy = true;
    $<HTMLButtonElement>('#vGen').disabled = true; $<HTMLButtonElement>('#vAgain').disabled = true;
    const prog = $<HTMLProgressElement>('#vProg');
    prog.hidden = false; prog.value = 0;
    const t0 = performance.now();
    const all: GenerateResult[] = more && res && !stale && JSON.stringify(res.spec) === JSON.stringify(spec) ? res.choices.map(ch => ch.r) : [];
    const had = all.length;
    const enough = () => new Set(all.slice(had).filter(r => r.check.ok).map(layoutKey)).size >= CHOICES;
    try {
      for (let k = 0, lane = 0; k < ROUNDS && !(k > 0 && !thorough && enough()); k++) {
        msg(k && !all.some(r => r.check.ok) ? 'No verified layout yet: trying more…' : 'Placing parts and routing links…');
        const seeds = Array.from({ length: LANES }, () => seed++), profiles = seeds.map(() => PROFILES[lane++ % PROFILES.length]);
        const got = await round(spec, seeds, profiles, effort, f => { prog.value = (k + f) / ROUNDS; });
        if (!busy) return; // stopped
        for (const r of got) if (r) all.push(r);
      }
    } finally {
      stop();
    }
    if (!all.length) { msg('<span class="warnc">The layout generator failed.</span>'); return; }
    res = { spec, choices: chooseLayouts(all, CHOICES), pick: 0, name: c.name }; stale = false;
    draw((performance.now() - t0) / 1000);
  }

  function draw(seconds?: number): void {
    $('#vAgain').hidden = !res;
    $('#vDownloads').hidden = !res;
    $('#vChoices').hidden = !res || res.choices.length < 2;
    if (!res) { $('#vView').innerHTML = ''; $('#vInfo').innerHTML = ''; $('#vChoices').innerHTML = ''; return; }
    const { spec, choices, pick } = res, r = choices[pick].r, b = r.board, cutsView = $<HTMLInputElement>('#vCutsView').checked;
    const plural = (k: number, w: string) => `${k} ${w}${k === 1 ? '' : 's'}`;
    $('#vChoices').innerHTML = choices.map((ch, k) => `<button data-pick="${k}" aria-pressed="${k === pick}"><b>Layout ${k + 1}: ${ch.r.board.cols} × ${ch.r.board.rows}</b>`
      + `<small>${plural(ch.r.board.links.length, 'link')}, ${plural(ch.r.board.cuts.length, 'cut')}${ch.tags.length ? ` · ${ch.tags.join(', ')}` : ''}</small></button>`).join('');
    const figure = (title: string, svg: string) => `<figure><figcaption>${title}</figcaption>${svg}</figure>`;
    $('#vView').innerHTML = figure('Parts', veroSvg(spec, b).svg) + (cutsView ? figure('Cuts and links', veroSvg(spec, b, { parts: false }).svg) : '');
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
      + `<p class="hint">Seen from the component side, strips left to right, input on the left; holes are named by row letter and column number. Turned over to cut, the columns run the other way.</p>`
      + `<div class="vero-lists">`
      + `<div><h3>Cuts</h3><p>${cuts.join(', ') || 'None'}</p><h3>Links</h3><p>${links.join(', ') || 'None'}</p></div>`
      + `<div>${pinouts || chips ? `<h3>Pinouts to check</h3><ul>${pinouts}${chips}</ul>` : ''}${list('Off-board wiring', spec.offBoard)}${list('Notes', spec.notes)}${list('Warnings', spec.warnings)}</div>`
      + `</div>`;
    msg(stale ? '<span class="warnc">The schematic has changed: generate the layout again.</span>' : '');
  }

  // The layout options are remembered (where the browser allows it).
  const KEY = 'pedal-filter-lab.vero';
  try {
    const saved = JSON.parse(localStorage.getItem(KEY) ?? '{}') as { upright?: boolean; effort?: string; cutsView?: boolean };
    $<HTMLInputElement>('#vUpright').checked = !!saved.upright;
    if (saved.effort) $<HTMLSelectElement>('#vEffort').value = saved.effort;
    if (saved.cutsView === false) $<HTMLInputElement>('#vCutsView').checked = false;
  } catch { /* storage blocked: defaults */ }
  const remember = () => {
    try {
      localStorage.setItem(KEY, JSON.stringify({ upright: $<HTMLInputElement>('#vUpright').checked, effort: $<HTMLSelectElement>('#vEffort').value, cutsView: $<HTMLInputElement>('#vCutsView').checked }));
    } catch { /* not kept */ }
  };
  $('#vUpright').addEventListener('change', remember);
  $('#vEffort').addEventListener('change', remember);
  $('#vCutsView').addEventListener('change', remember);

  $('#vGen').addEventListener('click', () => { void generate(); });
  $('#vAgain').addEventListener('click', () => { void generate(true); });
  $('#vCutsView').addEventListener('change', () => draw());
  $('#vChoices').addEventListener('click', e => {
    const k = (e.target as HTMLElement).closest<HTMLElement>('[data-pick]')?.dataset.pick;
    if (res && k !== undefined) { res.pick = +k; draw(); }
  });
  // The chosen layout, with the cuts and links view beside it when that's shown.
  const sheet = () => veroSheet(res!.spec, res!.choices[res!.pick].r.board, { cuts: $<HTMLInputElement>('#vCutsView').checked });
  const fileName = (ext: string) => `${safeFileName(res!.name)}-veroboard${res!.choices.length > 1 ? `-${res!.pick + 1}` : ''}.${ext}`;
  $('#vSvg').addEventListener('click', () => {
    if (!res) return;
    // True size: 0.1" between holes when printed at 100 %.
    const d = sheet();
    const svg = d.svg.replace(`width="${d.width}" height="${d.height}"`, `width="${d.widthMm.toFixed(2)}mm" height="${d.heightMm.toFixed(2)}mm"`);
    download(fileName('svg'), svg, 'image/svg+xml');
  });
  $('#vPng').addEventListener('click', async () => {
    if (!res) return;
    const d = sheet();
    download(fileName('png'), await svgToPng(d.svg, d.width * 2, d.height * 2));
  });

  return {
    invalidate: () => { if (res && !stale) { stale = true; msg('<span class="warnc">The schematic has changed: generate the layout again.</span>'); } },
    reset: () => { stop(); res = null; stale = false; draw(); msg('Lays the schematic out on stripboard and checks every connection against it.'); },
  };
}

