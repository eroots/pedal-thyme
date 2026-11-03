// Generates one veroboard layout off the main thread (one seed and profile per worker; the panel runs several).
import { generateLayout, type GenerateResult, type Profile } from './generate';
import type { BoardSpec } from './spec';

export interface VeroRequest { spec: BoardSpec; seed: number; effort: number; profile?: Profile }
export type VeroMessage =
  | { type: 'progress'; fraction: number }
  | { type: 'done'; result: GenerateResult }
  | { type: 'error'; message: string };

self.onmessage = (e: MessageEvent<VeroRequest>) => {
  const post = (m: VeroMessage) => (self as unknown as Worker).postMessage(m);
  try {
    const result = generateLayout(e.data.spec, { seed: e.data.seed, effort: e.data.effort, profile: e.data.profile, runs: 1, onProgress: fraction => post({ type: 'progress', fraction }) });
    post({ type: 'done', result });
  } catch (err) {
    post({ type: 'error', message: (err as Error).message || String(err) });
  }
};
