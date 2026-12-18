import type { ExtraTime } from './extra-time-kinds.js';

/** The accommodation as an exact fraction: a third is 4/3, never 1.33. */
function factorOf(extraTime: ExtraTime): { readonly numerator: number; readonly denominator: number } {
  switch (extraTime.kind) {
    case 'none':
      return { numerator: 1, denominator: 1 };
    case 'one_third':
      return { numerator: 4, denominator: 3 };
    case 'custom':
      return { numerator: 100 + extraTime.percent, denominator: 100 };
  }
}

/**
 * When a limit of `limitSeconds`, started at `startMs`, runs out for this student (spec of step 2,
 * E4). Rounded up to the millisecond: no student loses time to a rounding.
 */
export function deadlineFrom(startMs: number, limitSeconds: number, extraTime: ExtraTime): number {
  const { numerator, denominator } = factorOf(extraTime);
  return startMs + Math.ceil((limitSeconds * 1_000 * numerator) / denominator);
}
