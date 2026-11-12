// The pedals in the library folder, gathered at build time (see library-plugin.mjs).
declare module 'virtual:pedals' {
  export interface Picture { src: string; width: number; height: number }
  export interface LibraryPedal {
    /** Its folder name: its id in links. */
    slug: string;
    name: string; type: string; summary: string; description: string;
    /** Parts that differ from the original design, one per entry. */
    substitutions: string[];
    /** Main picture first; each at the card's size and the details' size. */
    photos: { thumb: Picture; full: Picture }[];
    /** Its saved schematic without the extras, or null if it has none (then it has no curves). */
    project: unknown;
  }
  const pedals: LibraryPedal[];
  export default pedals;
}
