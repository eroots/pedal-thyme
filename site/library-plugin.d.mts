import type { Plugin } from 'vite';
/** Reads the library folder (PEDAL_LIBRARY, or the samples) into `virtual:pedals` and resizes its pictures. */
export function library(): Plugin;
