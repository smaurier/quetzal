import { describe, it, expect } from 'vitest';
import { deadlineFrom } from './attempt-clock.js';

const START = 1_700_000_000_000;

/**
 * Spec of step 2, E4: the deadline of an evaluation or of a question, accommodation included, rounded
 * up to the millisecond so that no student ever loses time to a rounding.
 */
describe('deadlineFrom', () => {
  it('adds the limit as it is when the student has no accommodation', () => {
    expect(deadlineFrom(START, 20, { kind: 'none' })).toBe(START + 20_000);
  });

  it('gives exactly a third more, not 33 percent', () => {
    expect(deadlineFrom(START, 3_600, { kind: 'one_third' })).toBe(START + 4_800_000);
    expect(deadlineFrom(START, 3_300, { kind: 'one_third' })).toBe(START + 4_400_000);
  });

  /** A limit in whole seconds and a whole percentage always land on a whole millisecond; a third does not. */
  it('rounds a third of a millisecond up, never down', () => {
    expect(deadlineFrom(START, 20, { kind: 'one_third' })).toBe(START + 26_667);
    expect(deadlineFrom(START, 1, { kind: 'one_third' })).toBe(START + 1_334);
  });

  it('applies a custom percentage, up to ten times the limit', () => {
    expect(deadlineFrom(START, 60, { kind: 'custom', percent: 50 })).toBe(START + 90_000);
    expect(deadlineFrom(START, 10, { kind: 'custom', percent: 33 })).toBe(START + 13_300);
    expect(deadlineFrom(START, 60, { kind: 'custom', percent: 900 })).toBe(START + 600_000);
  });
});
