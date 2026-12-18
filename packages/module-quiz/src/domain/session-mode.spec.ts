import { describe, it, expect } from 'vitest';
import { isSessionMode } from './session-mode.js';

describe('isSessionMode', () => {
  /** Spec of step 2, E1: the evaluation is a third mode, next to the challenge and the test. */
  it('knows the challenge, the test and the evaluation', () => {
    expect(['defi', 'controle', 'evaluation'].map(isSessionMode)).toEqual([true, true, true]);
  });

  it('refuses anything else', () => {
    expect(isSessionMode('examen')).toBe(false);
  });
});
