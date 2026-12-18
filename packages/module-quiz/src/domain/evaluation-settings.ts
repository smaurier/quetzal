import { InvalidEvaluationSettingsError } from './errors.js';
import {
  GLOBAL_TIME_LIMIT_MAX,
  GLOBAL_TIME_LIMIT_MIN,
  type EvaluationSettings,
  type EvaluationTiming,
} from './evaluation-timings.js';
import type { SessionMode } from './session-mode.js';

export interface EvaluationSettingsRequest {
  readonly mode: SessionMode;
  readonly rosterId: string | null;
  readonly timing: EvaluationTiming | null;
  readonly globalTimeLimit: number | null;
  readonly allowGoBack: boolean;
}

/**
 * The settings of an evaluation, or `null` for a challenge or a test, which carry none. Spec of
 * step 2: E2 (always a class), E3 (one timing out of three, a global limit only under `global`), E5
 * (never going back under `per_question`).
 */
export function evaluationSettings(request: EvaluationSettingsRequest): EvaluationSettings | null {
  if (request.mode !== 'evaluation') {
    if (request.timing !== null || request.globalTimeLimit !== null || request.allowGoBack) {
      throw new InvalidEvaluationSettingsError(`settings on a ${request.mode} session`);
    }
    return null;
  }
  if (request.rosterId === null) throw new InvalidEvaluationSettingsError('no class');
  if (request.timing === null) throw new InvalidEvaluationSettingsError('no timing');

  if (request.timing === 'global') {
    const limit = request.globalTimeLimit;
    if (limit === null || !Number.isInteger(limit) || limit < GLOBAL_TIME_LIMIT_MIN || limit > GLOBAL_TIME_LIMIT_MAX) {
      throw new InvalidEvaluationSettingsError(`global time limit ${String(limit)}`);
    }
  } else if (request.globalTimeLimit !== null) {
    throw new InvalidEvaluationSettingsError(`global time limit under ${request.timing}`);
  }

  if (request.timing === 'per_question' && request.allowGoBack) {
    throw new InvalidEvaluationSettingsError('going back under per_question');
  }
  return { timing: request.timing, globalTimeLimit: request.globalTimeLimit, allowGoBack: request.allowGoBack };
}
