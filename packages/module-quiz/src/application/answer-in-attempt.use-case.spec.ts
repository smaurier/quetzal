import { describe, it, expect } from 'vitest';
import {
  AnswerTooLateError,
  AttemptNotFoundError,
  InvalidAnswerError,
  NoQuestionOpenError,
  SeatNotHeldError,
} from '../domain/errors.js';
import type { EvaluationSettings } from '../domain/evaluation-timings.js';
import { GRACE_MS } from '../domain/scoring.js';
import { AnswerInAttemptUseCase } from './answer-in-attempt.use-case.js';
import { FakeAttemptRepository } from './testing/fake-attempt-repository.js';
import { FakeSessionRepository, frozenQuestionOf, sessionOf } from './testing/fake-repositories.js';

const T0 = 1_700_000_000_000;
const LINEAR: EvaluationSettings = { timing: 'global', globalTimeLimit: 600, allowGoBack: false };
const FREE: EvaluationSettings = { timing: 'global', globalTimeLimit: 600, allowGoBack: true };

async function build(settings: EvaluationSettings, options: { started?: boolean } = {}) {
  const sessions = new FakeSessionRepository();
  sessions.add(sessionOf({
    status: 'en-cours', mode: 'evaluation', rosterId: 'roster-1', evaluation: settings,
    questions: [1, 2, 3].map((rank) => frozenQuestionOf(rank, { id: `sq-${rank}`, timeLimitResolved: null })),
    participants: [{ id: 'p-lucas', participantIndex: 1, name: null, score: 0, joinedAt: new Date(0), memberNames: ['Lucas'] }],
    seats: [{ participantId: 'p-lucas', studentId: 'student-lucas', holderGuestId: 'g-1' }],
  }));
  const attempts = new FakeAttemptRepository(sessions);
  let attemptId = '';
  if (options.started !== false) {
    attemptId = (await attempts.start({
      participantId: 'p-lucas', startedAt: new Date(T0), deadlineAt: new Date(T0 + 600_000), extraTime: { kind: 'none' },
    })).id;
  }
  let now = T0;
  return {
    sessions,
    attempts,
    useCase: new AnswerInAttemptUseCase(sessions, attempts, () => now),
    at: (ms: number) => { now = T0 + ms; },
    open: (sessionQuestionId: string, ms: number, closedMs?: number) => attempts.openQuestion({
      attemptId, sessionQuestionId, openedAt: new Date(T0 + ms), deadlineAt: null,
    }).then(() => closedMs === undefined ? undefined
      : attempts.closeQuestion({ attemptId, sessionQuestionId, closedAt: new Date(T0 + closedMs) })),
    submit: (ms: number) => attempts.submit({ attemptId, submittedAt: new Date(T0 + ms) }),
  };
}

const LUCAS = { sessionId: 'session-1', participantId: 'p-lucas', guestId: 'g-1' };

/** Spec of step 2, E7 and E8: saved as it goes, worth a point or none, never told back. */
describe('AnswerInAttemptUseCase', () => {
  it('saves the answer with the student time, and says only that it is saved', async () => {
    const { sessions, useCase, at, open } = await build(LINEAR);
    await open('sq-1', 2_000);
    at(5_000);
    const saved = await useCase.execute({ ...LUCAS, sessionQuestionId: 'sq-1', optionId: 'o-juste-1' });

    expect(saved).toEqual({ sessionQuestionId: 'sq-1', dansLaGrace: false });
    expect(await sessions.answersFor('sq-1')).toEqual([expect.objectContaining({
      optionId: 'o-juste-1', isCorrect: true, points: 1, elapsedMs: 3_000, authorGuestId: 'g-1',
    })]);
  });

  it('rewrites the answer while the question is open, and keeps one', async () => {
    const { sessions, useCase, open } = await build(LINEAR);
    await open('sq-1', 0);
    await useCase.execute({ ...LUCAS, sessionQuestionId: 'sq-1', optionId: 'o-juste-1' });
    await useCase.execute({ ...LUCAS, sessionQuestionId: 'sq-1', optionId: 'o-faux-1' });
    expect((await sessions.answersFor('sq-1')).map((a) => [a.optionId, a.points])).toEqual([['o-faux-1', 0]]);
  });

  it('receives a text in flight within the grace after the deadline, and nothing after', async () => {
    const { sessions, useCase, at, open } = await build(LINEAR);
    await open('sq-1', 0);
    at(600_000 + GRACE_MS);
    expect((await useCase.execute({ ...LUCAS, sessionQuestionId: 'sq-1', value: 'silla' })).dansLaGrace).toBe(true);
    at(600_001 + GRACE_MS);
    await expect(useCase.execute({ ...LUCAS, sessionQuestionId: 'sq-1', value: 'mesa' })).rejects.toThrow(AnswerTooLateError);
    expect((await sessions.answersFor('sq-1')).map((a) => a.value)).toEqual(['silla']);
  });

  it('refuses, in a linear copy, a question moved on from and a question not shown yet', async () => {
    const { sessions, useCase, at, open } = await build(LINEAR);
    await open('sq-1', 0, 1_000);
    await open('sq-2', 1_000);
    at(1_001 + GRACE_MS);
    await expect(useCase.execute({ ...LUCAS, sessionQuestionId: 'sq-1', optionId: 'o-juste-1' })).rejects.toThrow(AnswerTooLateError);
    await expect(useCase.execute({ ...LUCAS, sessionQuestionId: 'sq-3', optionId: 'o-juste-3' })).rejects.toThrow(NoQuestionOpenError);
    expect(await sessions.allAnswers('session-1')).toEqual([]);
  });

  it('answers any question already shown when going back is allowed', async () => {
    const { sessions, useCase, at, open } = await build(FREE);
    await open('sq-1', 0);
    await open('sq-2', 1_000);
    at(50_000);
    await useCase.execute({ ...LUCAS, sessionQuestionId: 'sq-1', optionId: 'o-juste-1' });
    expect(await sessions.answersFor('sq-1')).toHaveLength(1);
  });

  it('refuses a handed-in copy once the grace passed', async () => {
    const { useCase, at, open, submit } = await build(FREE);
    await open('sq-1', 0);
    await submit(10_000);
    at(10_001 + GRACE_MS);
    await expect(useCase.execute({ ...LUCAS, sessionQuestionId: 'sq-1', optionId: 'o-juste-1' })).rejects.toThrow(AnswerTooLateError);
  });

  it('refuses an empty answer, a device that does not hold the name, and a student who never started', async () => {
    const { useCase, open } = await build(LINEAR);
    await open('sq-1', 0);
    await expect(useCase.execute({ ...LUCAS, sessionQuestionId: 'sq-1' })).rejects.toThrow(InvalidAnswerError);
    await expect(useCase.execute({ ...LUCAS, guestId: 'g-other', sessionQuestionId: 'sq-1', optionId: 'o-juste-1' }))
      .rejects.toThrow(SeatNotHeldError);
    const notStarted = await build(LINEAR, { started: false });
    await expect(notStarted.useCase.execute({ ...LUCAS, sessionQuestionId: 'sq-1', optionId: 'o-juste-1' }))
      .rejects.toThrow(AttemptNotFoundError);
  });
});
