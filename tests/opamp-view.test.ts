import { describe, expect, it } from 'vitest';
import { switchPartView } from '../src/builder/doc';
import { TEMPLATES } from '../src/builder/templates';
import { extract, pinsOf } from '../src/schematic/extract';
import { opAmpPinMap, opAmpView } from '../src/schematic/library';
import type { Schematic } from '../src/schematic/types';

/** Switch an op-amp between its triangle and its 8-pin package, as the Properties checkbox does. */
function toggle(doc: Schematic, id: string): Schematic {
  const p = doc.parts.find(q => q.id === id)!, from = opAmpView(p);
  const props = { pins: from === 'triangle' ? 'all' as const : undefined };
  const to = opAmpView({ ...p, props: { ...p.props, ...props } });
  const out = switchPartView(doc, id, { props, ...(from === 'triangle' && p.mirror ? { mirror: undefined } : {}) }, opAmpPinMap(from, to));
  expect(out, `${p.ref} ${from} → ${to}`).not.toBeNull();
  return out!;
}

/** The wiring as groups of pins (the op-amp's signal pins named by role, other parts as they are). */
function wiring(doc: Schematic, id: string): string {
  const ex = extract(doc), p = doc.parts.find(q => q.id === id)!, v = opAmpView(p);
  const role: Record<string, string> = v === 'triangle' ? { '+': 'p', '-': 'n', out: 'o' } : v === 'single' ? { '3': 'p', '2': 'n', '6': 'o' } : { '3': 'p', '2': 'n', '1': 'o' };
  const groups = new Map<string, string[]>();
  for (const [k, net] of ex.pinNet) {
    const i = k.lastIndexOf(':'), pid = k.slice(0, i), pin = k.slice(i + 1);
    if (pid === id && !role[pin]) continue;
    const name = pid === id ? `${id}:${role[pin]}` : k;
    groups.set(net, [...(groups.get(net) ?? []), name]);
  }
  return [...groups.values()].map(g => g.sort().join(',')).filter(g => g.includes(',')).sort().join(' | ');
}

describe('switching an op-amp between triangle and package', () => {
  for (const tid of ['ts', 'rat', 'zendrive']) {
    it(`${tid}: twelve switches back and forth keep every connection, with nothing left dangling`, () => {
      const doc0 = TEMPLATES.find(t => t.id === tid)!.build();
      for (const oa of doc0.parts.filter(p => p.kind === 'OA')) {
        let doc = doc0;
        const before = wiring(doc, oa.id);
        for (let k = 1; k <= 12; k++) {
          doc = toggle(doc, oa.id);
          expect(wiring(doc, oa.id), `${tid} ${oa.ref} switch ${k}`).toBe(before);
          expect(extract(doc).issues.filter(i => /Wire end/.test(i.message)), `${tid} ${oa.ref} switch ${k}`).toEqual([]);
        }
      }
    });
  }

  it('back to the triangle, supply symbols left on pins 8 and 4 go too', () => {
    let doc = TEMPLATES.find(t => t.id === 'ts')!.build();
    const id = doc.parts.find(p => p.ref === 'U1')!.id;
    doc = toggle(doc, id);
    const pin = (n: string) => pinsOf(doc.parts.find(p => p.id === id)!).find(r => r.pin === n)!.at;
    doc = { ...doc, parts: [...doc.parts, { id: 'sv', kind: 'SUPPLY', x: pin('8')[0], y: pin('8')[1], rot: 0, value: 9, props: { name: '9V' } }, { id: 'sg', kind: 'GND', x: pin('4')[0], y: pin('4')[1], rot: 0 }] };
    expect(extract(doc).issues.filter(i => /pin [48]/.test(i.message))).toEqual([]);
    doc = toggle(doc, id);
    expect(doc.parts.some(p => p.id === 'sv' || p.id === 'sg')).toBe(false);
    expect(extract(doc).issues).toEqual([]);
  });
});
