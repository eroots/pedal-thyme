import type { Plugin } from 'vite';
/** Reads the library folder (PEDAL_LIBRARY, or the samples) into `virtual:pedals` and resizes its pictures. */
export function library(): Plugin;
/** One pedal as the plugin reads it (what pedalPage and sitemap need of it). */
export interface PagePedal {
  slug: string; name: string; alias: string; type: string; summary: string; description: string;
  status: 'available' | 'loan' | 'sold' | 'pedalboard'; photos: unknown[];
}
export const SITE_URL: string;
export function pedalPath(slug: string): string;
/** A pedal page's title, description and picture text. */
export function pedalMeta(p: PagePedal): { title: string; description: string; alt: string };
/** The main page's HTML with one pedal's title, description, picture and address. */
export function pedalPage(html: string, p: PagePedal): string;
export function sitemap(pedals: PagePedal[]): string;
export function robots(): string;
