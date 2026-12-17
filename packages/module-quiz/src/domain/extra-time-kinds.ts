/**
 * The shapes and bounds of an extra time, with no import: the roster editor reads them in the
 * browser, and `extra-time.ts` imports the domain errors, which would pull NestJS into the bundle.
 */
export const EXTRA_TIME_KINDS = ['none', 'one_third', 'custom'] as const;
export type ExtraTimeKind = (typeof EXTRA_TIME_KINDS)[number];

export const CUSTOM_EXTRA_TIME_MIN = 1;
/** Ten times the limit: the range WCAG 2.2.1 asks of an adjustable time limit (spec L4). */
export const CUSTOM_EXTRA_TIME_MAX = 900;

export type ExtraTime =
  | { readonly kind: 'none' }
  | { readonly kind: 'one_third' }
  | { readonly kind: 'custom'; readonly percent: number };
