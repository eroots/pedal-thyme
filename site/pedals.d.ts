// The pedals in the library folder and the site's settings, gathered at build time (see library-plugin.mjs).
declare module 'virtual:pedals' {
  export interface Picture { src: string; width: number; height: number }
  /** One physical pedal. */
  export interface LibraryPedal {
    /** Its folder name: its id in links. */
    slug: string;
    /** What it is based on, and (if it has one) its own name: then that is its title and `name` is "based on". */
    name: string; alias: string;
    /** Effect type (overdrive, fuzz…) and who made it (Rooted Audio build, modded…). */
    type: string; category: string;
    /** A few words that describe it ("Transparent", "Mid bump"). */
    tags: string[];
    summary: string; description: string;
    /** Parts that differ from the original design, one per entry. */
    substitutions: string[];
    /** Sale price (also the deposit) and its own weekly fee, if it has one; null when not set. */
    price: number | null; weekly: number | null;
    /** `pedalboard`: the maker's own, not for sale or loan: to try, and to have one built. */
    status: 'available' | 'loan' | 'sold' | 'pedalboard';
    /** Power supply, as text ("9V DC, centre negative"). */
    power: string;
    /** Main picture first; each at the card's size and the details' size. On a card several builds
     *  share, each says its own build's status (the card's `status` is the best of them). */
    photos: { thumb: Picture; full: Picture; status?: LibraryPedal['status'] }[];
    /** How many builds of it share this card (1: just this one), and the other builds' folder names. */
    builds: number; aka: string[];
    /** Ticked in the inventory app: first on the shelf, and in the picture a shared link shows. */
    featured: boolean;
    /** Its saved schematic without the extras, or null if it has none (then it has no curves). */
    project: unknown;
  }
  /** site/site.json in the library folder. */
  export interface SiteSettings {
    title: string;
    /** False for the site without prices or fees: what each pedal's status means, and "get in touch" for terms. */
    show_prices: boolean;
    /** The weekly fee as a share of the price, where a pedal has none of its own; and where fees stop. */
    weekly_percent: number; cap_percent: number; minimum_weeks: number;
    /** Where requests go; empty until they exist. */
    email: string; instagram: string; facebook: string;
    /** The contact form's Turnstile site key (PEDAL_TURNSTILE_SITE_KEY in .env.local), or Cloudflare's test key. */
    turnstile: string;
  }
  const pedals: LibraryPedal[];
  export default pedals;
  export const site: SiteSettings;
}
