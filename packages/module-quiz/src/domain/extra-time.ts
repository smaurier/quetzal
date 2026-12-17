import { InvalidExtraTimeError } from './errors.js';

export const EXTRA_TIME_KINDS = ['none', 'one_third', 'custom'] as const;
export type ExtraTimeKind = (typeof EXTRA_TIME_KINDS)[number];

export const CUSTOM_EXTRA_TIME_MIN = 1;
/** Ten times the limit: the range WCAG 2.2.1 asks of an adjustable time limit (spec L4). */
export const CUSTOM_EXTRA_TIME_MAX = 900;

export type ExtraTime =
  | { readonly kind: 'none' }
  | { readonly kind: 'one_third' }
  | { readonly kind: 'custom'; readonly percent: number };

function isExtraTimeKind(value: string): value is ExtraTimeKind {
  return (EXTRA_TIME_KINDS as readonly string[]).includes(value);
}

export function extraTimeOf(kind: string, percent: number | null): ExtraTime {
  if (!isExtraTimeKind(kind)) throw new InvalidExtraTimeError(`forme inconnue ${kind}`);
  if (kind !== 'custom') {
    if (percent !== null) throw new InvalidExtraTimeError(`pourcentage sur la forme ${kind}`);
    return { kind };
  }
  if (percent === null) throw new InvalidExtraTimeError('pourcentage manquant');
  if (!Number.isInteger(percent) || percent < CUSTOM_EXTRA_TIME_MIN || percent > CUSTOM_EXTRA_TIME_MAX) {
    throw new InvalidExtraTimeError(`pourcentage hors de ${String(CUSTOM_EXTRA_TIME_MIN)} à ${String(CUSTOM_EXTRA_TIME_MAX)}`);
  }
  return { kind, percent };
}
