// The Builder's Veroboard section: generate stripboard layouts for the schematic (several seeds in
// parallel workers, each keeping a different measure of size small), offer the best three verified ones to
// choose from, show the chosen one with its cuts and links beside it, list the cuts, links and pinouts, and
// download it. Verified layouts stay with the schematic until a search finds better ones, or the schematic
// no longer matches them and they are generated again. Flat and upright layouts are kept as two sets: the
// upright checkbox shows one or the other, and searching adds to the set on show.
import { download } from '../ui/download';
import type { Extraction } from '../schematic/extract';
import type { Schematic } from '../schematic/types';
import { chooseLayouts, layoutKey, type Choice } from '../vero/choose';
import { PROFILES, type GenerateResult, type Profile } from '../vero/generate';
import { cutList, veroSheet, veroSvg } from '../vero/render';
import { layoutSet, packLayout, restoreLayout, withLayoutSet, type Restored, type SavedLayouts } from '../vero/saved';
import { boardSpec, standUpright, type BoardSpec } from '../vero/spec';
import type { VeroMessage, VeroRequest } from '../vero/vero.worker';
import VeroWorker from '../vero/vero.worker?worker&inline';
import { safeFileName, svgToPng } from './files';

export interface VeroContext { doc: Schematic; ex: Extraction; name: string }
export interface VeroPanel {
  /** The schematic changed: check the layouts against it. */
  invalidate(): void;
  /** Show these layouts (a tab's or a file's), for the schematic now showing. */
  load(saved: SavedLayouts | null): void;
}

const $ = <T extends HTMLElement = HTMLElement>(s: string) => document.querySelector<T>(s)!;
const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
/** Seeds tried at once, and rounds of them at most (fewer once there are enough verified layouts). */
const LANES = Math.max(2, Math.min(PROFILES.length * 2, (navigator.hardwareConcurrency || 4) - 1)), ROUNDS = 3;
/** Layouts offered to choose from. */
const CHOICES = 3;

const IDLE = 'Lays the schematic out on stripboard and checks every connection against it.';

export function initVeroPanel(ctx: () => VeroContext, changed: (saved: SavedLayouts, edited: boolean) => void): VeroPanel {
  /** What's kept with the schematic (null: nothing yet). */
  let saved: SavedLayouts | null = null;
  /** The layouts on show: a saved set checked against the schematic, or an unverified one to look at. */
  let res: { choices: Choice<Restored>[]; pick: number; kept: boolean } | null = null;
  let stale = false, seed = 1, busy = false, recheck: ReturnType<typeof setTimeout> | undefined;
  const workers = new Set<Worker>();
  const msg = (h: string) => { $('#vMsg').innerHTML = h; };

  function stop(): void {
    for (const w of workers) w.terminate();
    workers.clear();
    busy = false;
    $('#vProg').hidden = true;
    $<HTMLButtonElement>('#vGen').disabled = false;
    $<HTMLButtonElement>('#vAgain').disabled = false;
    $<HTMLInputElement>('#vUpright').disabled = false;
  }
  const uprightOn = () => $<HTMLInputElement>('#vUpright').checked;
  const setName = (upright: boolean) => (upright ? 'upright' : 'flat');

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

  /** Check the saved set on show (flat or upright) against the schematic as it is now, and show what still fits. */
  function refresh(note = '', seconds?: number): void {
    clearTimeout(recheck);
    stale = false; res = null;
    const upright = uprightOn(), set = layoutSet(saved, upright), other = layoutSet(saved, !upright).layouts.length;
    // Where the other set is, so switching to it is obvious.
    const alsoKept = other ? ` ${upright ? 'Untick' : 'Tick'} <b>Stand resistors and diodes upright</b> to see the ${setName(!upright)} layouts.` : '';
    if (set.layouts.length) {
      const c = ctx(), plain = boardSpec(c.doc, c.ex);
      const got = set.layouts.map(l => restoreLayout(plain, l));
      const fits = got.filter((r): r is Restored => 'saved' in r);
      if (!fits.length) {
        draw();
        msg(`<span class="warnc">The saved layouts don't match the schematic any more: ${esc((got[0] as { problem: string }).problem)} Undo the change to get them back, or generate again to replace them.</span>`);
        return;
      }
      const keep = fits.find(r => r.saved === set.pick) ?? fits[0];
      const choices = chooseLayouts(fits, CHOICES, keep);
      res = { choices, pick: Math.max(0, choices.findIndex(ch => ch.r === keep)), kept: true };
    }
    draw(seconds);
    msg(res ? note || alsoKept.trim() : other ? `No ${setName(upright)} layouts yet: <b>Generate layout</b> looks for some.${alsoKept}` : IDLE);
  }

  /** `more`: keep the layouts already found among the choices, and the chosen one on show. */
  async function generate(more = false): Promise<void> {
    if (busy) return;
    const c = ctx(), plain = boardSpec(c.doc, c.ex), upright = uprightOn();
    const spec = upright ? standUpright(plain) : plain;
    // A thorough search tries more arrangements (more seeds, each searched longer): seeds help more than time.
    const thorough = $<HTMLSelectElement>('#vEffort').value === '4', effort = thorough ? 2 : 1;
    if (spec.errors.length) { msg(`<span class="warnc">${spec.errors.map(esc).join(' ')}</span>`); return; }
    if (!spec.items.some(it => it.shape !== 'pad')) { msg('There are no parts to put on a board.'); return; }
    busy = true;
    $<HTMLButtonElement>('#vGen').disabled = true; $<HTMLButtonElement>('#vAgain').disabled = true;
    // The search fills the set on show: switching sets waits until it's done.
    $<HTMLInputElement>('#vUpright').disabled = true;
    const prog = $<HTMLProgressElement>('#vProg');
    prog.hidden = false; prog.value = 0;
    const t0 = performance.now();
    const found: GenerateResult[] = [];
    const enough = () => new Set(found.filter(r => r.check.ok).map(layoutKey)).size >= CHOICES;
    try {
      for (let k = 0, lane = 0; k < ROUNDS && !(k > 0 && !thorough && enough()); k++) {
        msg(k && !found.some(r => r.check.ok) && !res ? 'No verified layout yet: trying more…' : 'Placing parts and routing links…');
        const seeds = Array.from({ length: LANES }, () => seed++), profiles = seeds.map(() => PROFILES[lane++ % PROFILES.length]);
        const got = await round(spec, seeds, profiles, effort, f => { prog.value = (k + f) / ROUNDS; });
        if (!busy) return; // stopped
        for (const r of got) if (r) found.push(r);
      }
    } finally {
      stop();
    }
    const seconds = (performance.now() - t0) / 1000;
    if (!found.length) { msg('<span class="warnc">The layout generator failed.</span>'); return; }
    const verified = found.filter(r => r.check.ok).map(r => packLayout(spec, r.board, upright));
    const set = layoutSet(saved, upright), before = more && res?.kept ? set.layouts : [];
    if (!verified.length && !before.length) {
      // Nothing to keep: show the nearest miss, to look at only.
      const best = found.slice().sort((p, q) => p.cost - q.cost)[0];
      res = { choices: [{ r: { ...best, spec, saved: packLayout(spec, best.board, upright) }, tags: [] }], pick: 0, kept: false };
      stale = false;
      draw(seconds);
      msg('');
      return;
    }
    // The new layouts and those kept go through the same rebuilding, so they compare like for like.
    const pool = [...before, ...verified].map(l => restoreLayout(plain, l)).filter((r): r is Restored => 'saved' in r);
    const seen = new Set<string>(), unique = pool.filter(r => !seen.has(layoutKey(r)) && !!seen.add(layoutKey(r)));
    const held = before.length ? unique.find(r => r.saved === set.pick) : undefined;
    const choices = chooseLayouts(unique, CHOICES, held);
    const layouts = choices.map(ch => ch.r.saved), same = before.length === layouts.length && layouts.every(l => before.includes(l));
    // Kept even when nothing better turned up: a later search should carry on from here, not repeat these seeds.
    saved = withLayoutSet(saved, upright, layouts, held?.saved ?? layouts[0], seed);
    changed(saved, !same);
    // Checked again against the schematic as it is now (it may have been edited during the search).
    refresh(same ? 'Nothing better this time: your layouts are unchanged.' : '', seconds);
  }

  function draw(seconds?: number): void {
    // Once there are layouts, searching adds to them rather than starting over.
    $('#vGen').hidden = !!res?.kept;
    $('#vAgain').hidden = !res?.kept;
    $('#vDownloads').hidden = !res;
    $('#vChoices').hidden = !res || res.choices.length < 2;
    if (!res) { $('#vView').innerHTML = ''; $('#vInfo').innerHTML = ''; $('#vChoices').innerHTML = ''; return; }
    const { choices, pick } = res, r = choices[pick].r, spec = r.spec, b = r.board, cutsView = $<HTMLInputElement>('#vCutsView').checked;
    const plural = (k: number, w: string) => `${k} ${w}${k === 1 ? '' : 's'}`;
    $('#vChoices').innerHTML = choices.map((ch, k) => `<button data-pick="${k}" aria-pressed="${k === pick}"><b>Layout ${k + 1}: ${ch.r.board.cols} × ${ch.r.board.rows}</b>`
      + `<small>${plural(ch.r.board.links.length, 'link')}, ${plural(ch.r.board.cuts.length, 'cut')}${ch.tags.map(t => ` · ${t}`).join('')}</small></button>`).join('');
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
  // Flat and upright layouts are separate sets: show the other one.
  $('#vUpright').addEventListener('change', () => { if (!busy) refresh(); });
  $('#vEffort').addEventListener('change', remember);
  $('#vCutsView').addEventListener('change', remember);

  $('#vGen').addEventListener('click', () => { void generate(); });
  $('#vAgain').addEventListener('click', () => { void generate(true); });
  $('#vCutsView').addEventListener('change', () => draw());
  $('#vChoices').addEventListener('click', e => {
    const k = (e.target as HTMLElement).closest<HTMLElement>('[data-pick]')?.dataset.pick;
    if (!res || k === undefined || +k === res.pick) return;
    res.pick = +k;
    draw();
    // The choice stays with the schematic too.
    if (res.kept) {
      saved = withLayoutSet(saved, uprightOn(), res.choices.map(ch => ch.r.saved), res.choices[res.pick].r.saved, seed);
      changed(saved, true);
    }
  });
  // The chosen layout, with the cuts and links view beside it when that's shown.
  const sheet = () => { const r = res!.choices[res!.pick].r; return veroSheet(r.spec, r.board, { cuts: $<HTMLInputElement>('#vCutsView').checked }); };
  const fileName = (ext: string) => `${safeFileName(ctx().name)}-veroboard${res!.choices.length > 1 ? `-${res!.pick + 1}` : ''}.${ext}`;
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
    invalidate: () => {
      if (busy) return; // checked when the search ends
      if (saved) { clearTimeout(recheck); recheck = setTimeout(() => refresh(), 300); }
      if (res && !res.kept && !stale) { stale = true; msg('<span class="warnc">The schematic has changed: generate the layout again.</span>'); }
    },
    load: l => {
      stop();
      saved = l;
      if (l) seed = Math.max(seed, l.seed);
      refresh(l ? 'Saved with this schematic. <b>Try more</b> looks for better ones and keeps the one you chose.' : '');
    },
  };
}
