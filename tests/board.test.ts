import { beforeEach, describe, expect, it } from 'vitest';
import { BYPASS, loadingOf, loadingText, boardTerm, emptyBoard, isBoardText, loadBoardSession, makeBoardFile, parseBoard, saveBoardSession } from '../src/builder/board';
import { emptyDoc } from '../src/builder/doc';
import { makeProject } from '../src/builder/files';
import { joinStages } from '../src/engine/chain';
import { simulate } from '../src/builder/sim';
import type { Netlist } from '../src/engine/netlist';

const store = new Map<string, string>();
beforeEach(() => {
  store.clear();
  (globalThis as unknown as { localStorage: Storage }).localStorage = {
    getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => { store.set(k, String(v)); },
    removeItem: (k: string) => { store.delete(k); }, clear: () => store.clear(), key: () => null, length: 0,
  } as Storage;
});

describe('pedalboard', () => {
  it('writes and reads a board file (pedal files in order, on/off, with a copy of each)', () => {
    const ts = makeProject('Tube Screamer', emptyDoc()), fuzz = makeProject('Fuzz', emptyDoc());
    const text = JSON.stringify(makeBoardFile({ name: 'Main board', src: 'humbucker', load: 'amp' }, [
      { name: 'Fuzz', file: 'fuzz.pfl.json', on: false, project: fuzz },
      { name: 'Tube Screamer', file: null, on: true, project: ts },
    ]));
    expect(isBoardText(text)).toBe(true);
    expect(isBoardText(JSON.stringify(ts))).toBe(false);
    const b = parseBoard(text);
    expect(b).toMatchObject({ name: 'Main board', src: 'humbucker', load: 'amp' });
    expect(b.pedals.map(p => [p.name, p.file, p.on, p.project.name])).toEqual([['Fuzz', 'fuzz.pfl.json', false, 'Fuzz'], ['Tube Screamer', null, true, 'Tube Screamer']]);
    expect(() => parseBoard(JSON.stringify(ts))).toThrow(/isn’t a pedalboard/);
  });

  it('turns the source and load presets into a termination', () => {
    const src = { single: { R: 6e3, L: 2.5, C: 470e-12 } }, load = { amp: { R: 1e6, C: 470e-12 } };
    expect(boardTerm({ src: 'single', load: 'amp' }, src, load)).toEqual({
      src: { on: true, preset: 'single', R: 6e3, L: 2.5, C: 470e-12 }, load: { on: true, preset: 'amp', R: 1e6, C: 470e-12 },
    });
    expect(boardTerm({ src: 'ideal', load: 'none' }, src, load)).toBeNull();
  });

  it('remembers the board in use', () => {
    expect(loadBoardSession()).toEqual(emptyBoard());
    saveBoardSession({ name: 'B', pedals: [{ tab: 't1', on: true }, { tab: 't2', on: false }], src: 'single', load: 'amp', mode: 'compare', steps: 5, dirty: true });
    expect(loadBoardSession().pedals).toEqual([{ tab: 't1', on: true }, { tab: 't2', on: false }]);
  });

  it('knows where the signal is after each pedal of a joined chain', () => {
    const series = (r: number): Netlist => ({ input: 'in', output: 'out', elements: [{ type: 'R', name: 'R1', a: 'in', b: 'out', value: r }] });
    const { netlist, outputs } = joinStages([series(1), series(2), series(3)]);
    expect(outputs).toEqual(['u1:in', 'in', 'out']);
    expect(netlist.output).toBe('out');
    expect(BYPASS.input).toBe(BYPASS.output);
  });

  it('points out a pedal whose input loads the one before it, and suggests an input buffer', () => {
    const out10k: Netlist = { input: 'in', output: 'out', elements: [{ type: 'R', name: 'Ro', a: 'in', b: 'out', value: 10e3 }] };
    const zin = (r: number): Netlist => ({ input: 'in', output: 'in', elements: [{ type: 'R', name: 'Ri', a: 'in', b: '0', value: r }] });
    const freqs = [50, 100, 1000, 5000, 10000];
    const fake = (netlist: Netlist) => ({ netlist, pinNet: new Map(), nets: new Map(), issues: [] });
    const check = (r: number) => {
      const { netlist, outputs } = joinStages([out10k, zin(r)]);
      const after = simulate(fake(netlist), [{ ref: 'a', color: '', net: outputs[0] }], freqs).probes[0].mag;
      const alone = simulate(fake(out10k), [], freqs).out.mag;
      return loadingOf('Southland', 'GE-7', freqs, after, alone, 10e3, r);
    };
    const l = check(6.8e3)!;
    expect(l.at1k).toBeCloseTo(20 * Math.log10(6.8 / 16.8), 3);
    expect(l.spread).toBeCloseTo(0, 6);
    const text = loadingText(l, x => `${x / 1e3} kΩ`, f => `${f} Hz`);
    expect(text).toContain("GE-7's input (6.8 kΩ at 1 kHz) loads Southland's output (10 kΩ): −7.9 dB at 1 kHz.");
    expect(text).toContain('add a Unity buffer');
    expect(text).not.toContain('changes the tone');
    expect(check(1e6)).toBeNull();
  });
});

describe('pedalboard modes and incomplete pedals', () => {
  it('a board file keeps its Stack/Compare mode; older files open as a stack', async () => {
    const { BOARD_KIND } = await import('../src/builder/board');
    const p = makeProject('Fuzz', emptyDoc());
    const compare = parseBoard(JSON.stringify(makeBoardFile({ name: 'B', src: 'single', load: 'amp', mode: 'compare' }, [{ name: 'Fuzz', file: null, on: true, project: p }])));
    expect(compare.mode).toBe('compare');
    const old = parseBoard(JSON.stringify({ kind: BOARD_KIND, version: 1, name: 'Old', src: 'single', load: 'amp', pedals: [{ name: 'Fuzz', file: null, on: true, project: p }] }));
    expect(old.mode).toBe('stack');
  });

  it('keeps each pedal’s Compare sweep and the steps (session and file)', async () => {
    const p = makeProject('Fuzz', emptyDoc());
    const f = parseBoard(JSON.stringify(makeBoardFile({ name: 'B', src: 'single', load: 'amp', mode: 'compare', steps: 7 }, [
      { name: 'Fuzz', file: null, on: true, sweep: 'turn:VR1', project: p }, { name: 'Fuzz 2', file: null, on: true, project: p }])));
    expect(f.steps).toBe(7);
    expect(f.pedals.map(q => q.sweep)).toEqual(['turn:VR1', undefined]);
    saveBoardSession({ ...emptyBoard(), steps: 99, pedals: [{ tab: 't1', on: true, sweep: 'pos:SW1' }, { tab: 't2', on: true, sweep: 5 as unknown as string }] });
    const b = loadBoardSession();
    expect(b.steps).toBe(5);
    expect(b.pedals).toEqual([{ tab: 't1', on: true, sweep: 'pos:SW1' }, { tab: 't2', on: true }]);
  });

  it('a plot leaves headroom for a turn of any knob but the volume', async () => {
    const { knobReach, knobName, peakDb, simulate, stackReach, sweepTargets } = await import('../src/builder/sim');
    const { TEMPLATES } = await import('../src/builder/templates');
    const { extract } = await import('../src/schematic/extract');
    const { updatePart } = await import('../src/builder/doc');
    const { magRange } = await import('../src/ui/plot');
    const { freqGrid } = await import('../src/playground/analysis');
    const doc = TEMPLATES.find(t => t.id === 'ts')!.build(), freqs = freqGrid(20, 20000, 40);
    const peak = (d: typeof doc) => peakDb(simulate(extract(d), [], freqs, null).out.mag);
    const knobs = sweepTargets(doc, true).filter(t => t.id.startsWith('turn:')).map(t => doc.parts.find(p => p.id === t.id.slice(5))!);
    const quiet = knobs.filter(p => !/level|vol/i.test(knobName(doc, p))), loud = knobs.filter(p => !quiet.includes(p));
    expect(quiet.length).toBeGreaterThan(0);
    expect(loud.length).toBeGreaterThan(0);
    const noon = quiet.reduce((d, p) => updatePart(d, p.id, { props: { turn: 0.5 } }), doc);
    const r = knobReach(noon, freqs, null)!;
    expect(r.now).toBeCloseTo(r.noon, 9);
    expect(r.reach).toBeGreaterThan(r.noon);
    expect(r.reach).toBeLessThanOrEqual(r.noon + 30);
    // Each knob at 1 and 9 of 10 stays within the reach, and the reach stays put as it turns.
    for (const p of quiet) for (const turn of [0.1, 0.9]) {
      const turned = updatePart(noon, p.id, { props: { turn } });
      expect(peak(turned)).toBeLessThanOrEqual(r.reach + 1e-9);
      expect(knobReach(turned, freqs, null)!.reach).toBeCloseTo(r.reach, 9);
    }
    // The volume moves the reach with the curve.
    const quieter = knobReach(updatePart(noon, loud[0].id, { props: { turn: 0.2 } }), freqs, null)!;
    expect(quieter.reach).toBeLessThan(r.reach);
    // In a row: one pedal alone reaches what it does on its own, wherever its knobs are.
    const up = knobReach(updatePart(noon, quiet[0].id, { props: { turn: 0.9 } }), freqs, null)!;
    expect(stackReach(up.now, [up])).toBeCloseTo(r.reach, 9);
    // The scale's top covers the reach, with a little to spare.
    expect(magRange([[0, -10]], 10)[1]).toBe(18);
    expect(magRange([[0, -10]])[1]).toBe(6);
  }, 30000);   // its imports are slow when the whole suite runs at once

  it('a pedal on the board can sweep any of its knobs and switches, but not a trimpot', async () => {
    const { sweepTargets } = await import('../src/builder/sim');
    const { TEMPLATES } = await import('../src/builder/templates');
    const doc = TEMPLATES.find(t => t.id === 'ts')!.build();
    const unmarked = { ...doc, parts: doc.parts.map(q => ({ ...q, props: { ...q.props, sweep: undefined, trim: q.ref === 'VR3' || undefined } })) };
    expect(sweepTargets(unmarked)).toEqual([]);
    const ids = sweepTargets(unmarked, true).map(t => t.id);
    expect(ids).toContain('turn:' + doc.parts.find(q => q.ref === 'VR1')!.id);
    expect(ids).not.toContain('turn:' + doc.parts.find(q => q.ref === 'VR3')!.id);
    expect(ids.every(id => id.startsWith('turn:'))).toBe(true);
  });

  it('notices a pedal that passes no signal (jacks not connected), and sorts errors from warnings', async () => {
    const { isSilent, pedalIssues } = await import('../src/builder/board');
    const { sch } = await import('../src/schematic/build');
    const { extract } = await import('../src/schematic/extract');
    const { freqGrid } = await import('../src/playground/analysis');
    const f = freqGrid(20, 20000, 40);
    // Complete: IN —R— OUT with a load to ground.
    const ok = extract(sch().IN(0, 0).wire([0, 0], [10, 0]).R('R1', 40, 0, 0, 10e3).wire([70, 0], [130, 0]).R('R2', 100, 30, 90, 10e3).GND(100, 60).OUT(130, 0).build());
    expect(isSilent(simulate(ok, [], f).out.mag)).toBe(false);
    expect(pedalIssues(ok)).toEqual({ errors: [], warnings: [] });
    // Incomplete: the output jack isn't wired to anything.
    const open = extract(sch().IN(0, 0).wire([0, 0], [10, 0]).R('R1', 40, 0, 0, 10e3).R('R2', 100, 30, 90, 10e3).wire([70, 0], [100, 0]).GND(100, 60).OUT(300, 0).build());
    const issues = pedalIssues(open);
    expect(issues.errors).toEqual([]);
    expect(issues.warnings.join(' ')).toMatch(/not connected/i);
    expect(isSilent(simulate(open, [], f).out.mag)).toBe(true);
  });
});
