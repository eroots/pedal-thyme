// Which of the layouts found to offer: a few different ones, each good in its own way, to choose from.
import type { GenerateResult } from './generate';

export interface Choice<T extends GenerateResult = GenerateResult> { r: T; tags: string[] }

/** Same parts in the same places with the same links: the same layout. */
export const layoutKey = (r: GenerateResult) => JSON.stringify([r.board.places, r.board.links]);

/**
 * Up to `n` different layouts to choose from (verified ones if there are any): the best all round, then
 * the smallest, the one with the fewest strips and the one with the fewest links where they beat those
 * already chosen, then the next best all round; each tagged with what it does best of all those found.
 * `keep` (the layout chosen so far) always stays among them.
 */
export function chooseLayouts<T extends GenerateResult>(all: T[], n = 3, keep?: T): Choice<T>[] {
  const ok = all.filter(r => r.check.ok);
  if (!ok.length) return [{ r: all.slice().sort((p, q) => p.cost - q.cost)[0], tags: [] }];
  const seen = new Set<string>(), pool = ok.filter(r => !seen.has(layoutKey(r)) && !!seen.add(layoutKey(r)));
  const holes = (r: GenerateResult) => r.board.cols * r.board.rows, links = (r: GenerateResult) => r.board.links.length;
  // All round: the compact profile's measure, so layouts from every profile compare.
  const score = (r: GenerateResult) => 8 * (r.board.cols + r.board.rows) + holes(r) + 30 * links(r) + 2 * r.board.cuts.length;
  const byScore = pool.slice().sort((p, q) => score(p) - score(q));
  const tags: [string, (r: GenerateResult) => number][] = [['smallest', holes], ['fewest strips', r => r.board.rows], ['fewest links', links]];
  const picked = byScore.slice(0, 1);
  if (keep && !picked.includes(keep)) picked.push(keep);
  for (const [, f] of tags) {
    if (picked.length >= n) break;
    const best = byScore.find(r => f(r) === Math.min(...pool.map(f)));
    if (best && f(best) < Math.min(...picked.map(f))) picked.push(best);
  }
  for (const r of byScore) if (picked.length < n && !picked.includes(r)) picked.push(r);
  picked.sort((p, q) => score(p) - score(q));
  // A tag only where it tells the layouts apart.
  const least = (f: (r: GenerateResult) => number) => Math.min(...pool.map(f));
  return picked.map(r => ({ r, tags: tags.filter(([, f]) => f(r) === least(f) && picked.filter(q => f(q) === f(r)).length === 1).map(([t]) => t) }));
}
