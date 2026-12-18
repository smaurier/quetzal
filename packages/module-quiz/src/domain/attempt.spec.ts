import { describe, it, expect } from 'vitest';
import { GRACE_MS } from './scoring.js';
import {
  answerWindow,
  closureOf,
  nextQuestionToOpen,
  openQuestionOf,
  remainingMs,
  type AttemptSnapshot,
  type SeenQuestion,
} from './attempt.js';

const T0 = 1_700_000_000_000;

const SLOTS = [
  { sessionQuestionId: 'sq-1', rank: 1, timeLimitSeconds: 20 },
  { sessionQuestionId: 'sq-2', rank: 2, timeLimitSeconds: 20 },
  { sessionQuestionId: 'sq-3', rank: 3, timeLimitSeconds: 20 },
];

function seen(sessionQuestionId: string, overrides: Partial<SeenQuestion> = {}): SeenQuestion {
  return { sessionQuestionId, openedAt: T0, deadlineAt: null, closedAt: null, flagged: false, ...overrides };
}

function attempt(overrides: Partial<AttemptSnapshot> = {}): AttemptSnapshot {
  return {
    settings: { timing: 'global', globalTimeLimit: 600, allowGoBack: false },
    questions: SLOTS,
    startedAt: T0,
    deadlineAt: T0 + 600_000,
    submittedAt: null,
    sessionFinishedAt: null,
    seen: [],
    ...overrides,
  };
}

const perQuestion = (seenQuestions: readonly SeenQuestion[]) => attempt({
  settings: { timing: 'per_question', globalTimeLimit: null, allowGoBack: false },
  deadlineAt: null,
  seen: seenQuestions,
});

/** Spec of step 2, E6: a copy closes when handed in, when its time runs out, or when the teacher ends. */
describe('closureOf', () => {
  it('keeps a copy open while it has time', () => {
    expect(closureOf(attempt(), T0 + 599_999)).toEqual({ kind: 'open' });
  });

  it('closes a handed-in copy, a copy whose session ended, and a copy past its global deadline', () => {
    expect(closureOf(attempt({ submittedAt: T0 + 10 }), T0 + 20)).toEqual({ kind: 'closed', reason: 'submitted' });
    expect(closureOf(attempt({ sessionFinishedAt: T0 + 10 }), T0 + 20)).toEqual({ kind: 'closed', reason: 'finished' });
    expect(closureOf(attempt(), T0 + 600_001)).toEqual({ kind: 'closed', reason: 'expired' });
  });

  it('never expires a copy without a time limit', () => {
    const untimed = attempt({ settings: { timing: 'none', globalTimeLimit: null, allowGoBack: true }, deadlineAt: null });
    expect(closureOf(untimed, T0 + 86_400_000)).toEqual({ kind: 'open' });
  });

  /** E4: a question opens when the screen asks for it, so only the last one, once seen, ends the copy. */
  it('expires a copy timed per question only once its last question has run out', () => {
    const lastRunning = perQuestion([
      seen('sq-1', { closedAt: T0 + 5_000, deadlineAt: T0 + 20_000 }),
      seen('sq-2', { openedAt: T0 + 5_000, closedAt: T0 + 9_000, deadlineAt: T0 + 25_000 }),
      seen('sq-3', { openedAt: T0 + 9_000, deadlineAt: T0 + 29_000 }),
    ]);
    expect(closureOf(lastRunning, T0 + 29_000)).toEqual({ kind: 'open' });
    expect(closureOf(lastRunning, T0 + 29_001)).toEqual({ kind: 'closed', reason: 'expired' });
    expect(closureOf(perQuestion([seen('sq-1', { deadlineAt: T0 + 20_000 })]), T0 + 3_600_000)).toEqual({ kind: 'open' });
  });
});

/** E4 and E5: in a linear copy, one question at a time, in the teacher's order, opened on request. */
describe('openQuestionOf and nextQuestionToOpen, linear copy', () => {
  it('opens the first question first', () => {
    expect(openQuestionOf(attempt(), T0)).toBeNull();
    expect(nextQuestionToOpen(attempt(), T0)?.sessionQuestionId).toBe('sq-1');
  });

  it('keeps the current question until it is closed, then offers the next one', () => {
    const current = attempt({ seen: [seen('sq-1')] });
    expect(openQuestionOf(current, T0 + 1_000)?.sessionQuestionId).toBe('sq-1');
    expect(nextQuestionToOpen(current, T0 + 1_000)).toBeNull();

    const moved = attempt({ seen: [seen('sq-1', { closedAt: T0 + 2_000 })] });
    expect(openQuestionOf(moved, T0 + 3_000)).toBeNull();
    expect(nextQuestionToOpen(moved, T0 + 3_000)?.sessionQuestionId).toBe('sq-2');
  });

  it('treats a question past its own deadline as closed, without anyone writing it', () => {
    const ranOut = perQuestion([seen('sq-1', { deadlineAt: T0 + 20_000 })]);
    expect(openQuestionOf(ranOut, T0 + 20_000)?.sessionQuestionId).toBe('sq-1');
    expect(openQuestionOf(ranOut, T0 + 20_001)).toBeNull();
    expect(nextQuestionToOpen(ranOut, T0 + 20_001)?.sessionQuestionId).toBe('sq-2');
  });

  it('offers nothing once every question was seen, or once the copy is closed', () => {
    const allSeen = attempt({ seen: SLOTS.map((slot) => seen(slot.sessionQuestionId, { closedAt: T0 + 1 })) });
    expect(nextQuestionToOpen(allSeen, T0 + 2)).toBeNull();
    expect(nextQuestionToOpen(attempt(), T0 + 600_001)).toBeNull();
    expect(openQuestionOf(attempt({ seen: [seen('sq-1')], submittedAt: T0 + 5 }), T0 + 6)).toBeNull();
  });
});

/** E7: an answer is rewritten while its question is open for the student, grace included. */
describe('answerWindow', () => {
  it('accepts the current question of a linear copy, and refuses the others', () => {
    const current = attempt({ seen: [seen('sq-1', { closedAt: T0 + 1_000 }), seen('sq-2', { openedAt: T0 + 1_000 })] });
    expect(answerWindow(current, 'sq-2', T0 + 2_000)).toEqual({ kind: 'a-temps' });
    expect(answerWindow(current, 'sq-1', T0 + 2_000)).toEqual({ kind: 'trop-tard', raison: 'question-fermee' });
    expect(answerWindow(current, 'sq-3', T0 + 2_000)).toEqual({ kind: 'not-seen' });
  });

  it('takes the earlier of the question deadline and the global one, with the grace after it', () => {
    const tight = attempt({ deadlineAt: T0 + 10_000, seen: [seen('sq-1')] });
    expect(answerWindow(tight, 'sq-1', T0 + 10_000)).toEqual({ kind: 'a-temps' });
    expect(answerWindow(tight, 'sq-1', T0 + 10_000 + GRACE_MS)).toEqual({ kind: 'dans-la-grace' });
    expect(answerWindow(tight, 'sq-1', T0 + 10_001 + GRACE_MS)).toEqual({ kind: 'trop-tard', raison: 'echeance-depassee' });

    const ownDeadline = perQuestion([seen('sq-1', { deadlineAt: T0 + 20_000 })]);
    expect(answerWindow(ownDeadline, 'sq-1', T0 + 20_001 + GRACE_MS)).toEqual({ kind: 'trop-tard', raison: 'echeance-depassee' });
  });

  it('refuses after the copy is handed in or the session ended, grace passed', () => {
    const handedIn = attempt({ seen: [seen('sq-1')], submittedAt: T0 + 1_000 });
    expect(answerWindow(handedIn, 'sq-1', T0 + 1_000 + GRACE_MS)).toEqual({ kind: 'dans-la-grace' });
    expect(answerWindow(handedIn, 'sq-1', T0 + 1_001 + GRACE_MS)).toEqual({ kind: 'trop-tard', raison: 'question-fermee' });
    const ended = attempt({ seen: [seen('sq-1')], sessionFinishedAt: T0 + 1_000 });
    expect(answerWindow(ended, 'sq-1', T0 + 1_001 + GRACE_MS)).toEqual({ kind: 'trop-tard', raison: 'question-fermee' });
  });

  /** E5: with going back, any question already shown stays answerable until the copy closes. */
  it('accepts any question already shown when going back is allowed', () => {
    const free = attempt({
      settings: { timing: 'global', globalTimeLimit: 600, allowGoBack: true },
      seen: [seen('sq-1'), seen('sq-3', { openedAt: T0 + 4_000 })],
    });
    expect(answerWindow(free, 'sq-1', T0 + 5_000)).toEqual({ kind: 'a-temps' });
    expect(answerWindow(free, 'sq-3', T0 + 5_000)).toEqual({ kind: 'a-temps' });
    expect(answerWindow(free, 'sq-2', T0 + 5_000)).toEqual({ kind: 'not-seen' });
  });
});

/** E4: the screen receives a duration, the one that counts, never an instant. */
describe('remainingMs', () => {
  it('counts down the global deadline, or the question one when it comes first', () => {
    expect(remainingMs(attempt(), T0 + 100_000)).toBe(500_000);
    const perQuestionRunning = perQuestion([seen('sq-1', { deadlineAt: T0 + 20_000 })]);
    expect(remainingMs(perQuestionRunning, T0 + 15_000)).toBe(5_000);
    const tight = attempt({ deadlineAt: T0 + 10_000, seen: [seen('sq-1', { deadlineAt: T0 + 20_000 })] });
    expect(remainingMs(tight, T0 + 4_000)).toBe(6_000);
  });

  it('has no duration without a time limit, and never goes below zero', () => {
    const untimed = attempt({ settings: { timing: 'none', globalTimeLimit: null, allowGoBack: false }, deadlineAt: null });
    expect(remainingMs(untimed, T0)).toBeNull();
    expect(remainingMs(attempt(), T0 + 900_000)).toBe(0);
  });
});
