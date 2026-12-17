// The order of the shelf, shared by the page (viewer.ts) and the build (library-plugin.mjs, for the
// link picture), so "the first Featured pedals" are the same pedals in both.
import { hasCurve } from './kinds.ts';

export interface ShelfPedal { featured: boolean; type: string; status: string; alias: string; name: string }
const STATUS_ORDER = ['available', 'loan', 'pedalboard', 'sold'];
const titleOf = (p: ShelfPedal) => p.alias || p.name;

/**
 * One shelf: the Featured pedals first, then a kind at a time (kinds with curves first, the fullest
 * first among them); within each, what can be had now comes first, then by name.
 */
export function shelfOrder<T>(items: T[], info: (item: T) => ShelfPedal): T[] {
  const ofKind = (kind: string) => items.filter(i => info(i).type === kind).length;
  const kinds = [...new Set(items.map(i => info(i).type))]
    .sort((a, b) => Number(hasCurve(b)) - Number(hasCurve(a)) || ofKind(b) - ofKind(a) || a.localeCompare(b));
  return [...items].sort((x, y) => {
    const a = info(x), b = info(y);
    return Number(b.featured) - Number(a.featured) || kinds.indexOf(a.type) - kinds.indexOf(b.type) ||
      STATUS_ORDER.indexOf(a.status) - STATUS_ORDER.indexOf(b.status) || titleOf(a).localeCompare(titleOf(b));
  });
}
