/**
 * The timings of an evaluation and their bounds, with no import: the session form reads them in the
 * browser, and `evaluation-settings.ts` imports the domain errors, which would pull NestJS into the
 * bundle (spec of step 2, E3).
 */
export const EVALUATION_TIMINGS = ['none', 'per_question', 'global'] as const;
export type EvaluationTiming = (typeof EVALUATION_TIMINGS)[number];

export function isEvaluationTiming(value: string): value is EvaluationTiming {
  return (EVALUATION_TIMINGS as readonly string[]).includes(value);
}

/** Seconds. */
export const EVALUATION_QUESTION_TIME_LIMIT_MIN = 5;
export const EVALUATION_QUESTION_TIME_LIMIT_MAX = 1_800;
export const EVALUATION_QUESTION_TIME_LIMIT_DEFAULT = 20;

/** Seconds: one minute to four hours. */
export const GLOBAL_TIME_LIMIT_MIN = 60;
export const GLOBAL_TIME_LIMIT_MAX = 14_400;

export interface EvaluationSettings {
  readonly timing: EvaluationTiming;
  /** Seconds, set exactly when the timing is `global`. */
  readonly globalTimeLimit: number | null;
  /** Never under `per_question`. */
  readonly allowGoBack: boolean;
}
