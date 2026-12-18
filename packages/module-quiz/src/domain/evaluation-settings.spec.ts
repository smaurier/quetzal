import { describe, it, expect } from 'vitest';
import { InvalidEvaluationSettingsError } from './errors.js';
import { evaluationSettings } from './evaluation-settings.js';
import { GLOBAL_TIME_LIMIT_MAX, GLOBAL_TIME_LIMIT_MIN } from './evaluation-timings.js';

const evaluation = {
  mode: 'evaluation' as const,
  rosterId: 'roster-1',
  timing: 'none' as const,
  globalTimeLimit: null,
  allowGoBack: false,
};

/** Spec of step 2, E2 and E3: an evaluation is always linked to a class, under one of three timings. */
describe('evaluationSettings', () => {
  it('has nothing to say about a challenge or a test that sets nothing', () => {
    expect(evaluationSettings({ ...evaluation, mode: 'defi', timing: null })).toBeNull();
    expect(evaluationSettings({ ...evaluation, mode: 'controle', rosterId: null, timing: null })).toBeNull();
  });

  it('refuses an evaluation setting on a challenge or a test', () => {
    expect(() => evaluationSettings({ ...evaluation, mode: 'defi' })).toThrow(InvalidEvaluationSettingsError);
    expect(() => evaluationSettings({ ...evaluation, mode: 'controle', timing: null, allowGoBack: true }))
      .toThrow(InvalidEvaluationSettingsError);
    expect(() => evaluationSettings({ ...evaluation, mode: 'controle', timing: null, globalTimeLimit: 600 }))
      .toThrow(InvalidEvaluationSettingsError);
  });

  it('refuses an evaluation without a class or without a timing', () => {
    expect(() => evaluationSettings({ ...evaluation, rosterId: null })).toThrow(InvalidEvaluationSettingsError);
    expect(() => evaluationSettings({ ...evaluation, timing: null })).toThrow(InvalidEvaluationSettingsError);
  });

  it('accepts an evaluation with no time limit, with or without going back', () => {
    expect(evaluationSettings(evaluation)).toEqual({ timing: 'none', globalTimeLimit: null, allowGoBack: false });
    expect(evaluationSettings({ ...evaluation, allowGoBack: true }))
      .toEqual({ timing: 'none', globalTimeLimit: null, allowGoBack: true });
  });

  it('accepts a global time limit within its bounds, and only there', () => {
    const global = { ...evaluation, timing: 'global' as const };
    expect(evaluationSettings({ ...global, globalTimeLimit: GLOBAL_TIME_LIMIT_MIN })?.globalTimeLimit).toBe(60);
    expect(evaluationSettings({ ...global, globalTimeLimit: GLOBAL_TIME_LIMIT_MAX })?.globalTimeLimit).toBe(14_400);
    expect(() => evaluationSettings({ ...global, globalTimeLimit: 59 })).toThrow(InvalidEvaluationSettingsError);
    expect(() => evaluationSettings({ ...global, globalTimeLimit: 14_401 })).toThrow(InvalidEvaluationSettingsError);
    expect(() => evaluationSettings({ ...global, globalTimeLimit: 90.5 })).toThrow(InvalidEvaluationSettingsError);
    expect(() => evaluationSettings({ ...global, globalTimeLimit: null })).toThrow(InvalidEvaluationSettingsError);
    expect(() => evaluationSettings({ ...evaluation, globalTimeLimit: 600 })).toThrow(InvalidEvaluationSettingsError);
    expect(() => evaluationSettings({ ...evaluation, timing: 'per_question', globalTimeLimit: 600 }))
      .toThrow(InvalidEvaluationSettingsError);
  });

  /** E5: going back to a question whose time ran out would give nothing, or free time. */
  it('refuses going back when the time is counted per question', () => {
    const perQuestion = { ...evaluation, timing: 'per_question' as const };
    expect(evaluationSettings(perQuestion)).toEqual({ timing: 'per_question', globalTimeLimit: null, allowGoBack: false });
    expect(() => evaluationSettings({ ...perQuestion, allowGoBack: true })).toThrow(InvalidEvaluationSettingsError);
  });
});
