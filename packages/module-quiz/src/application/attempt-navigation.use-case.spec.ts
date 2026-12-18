import { describe, it, expect } from 'vitest';
import {
  AttemptClosedError,
  AttemptNotFoundError,
  GestureNotAllowedError,
  QuestionNotFoundError,
  SeatNotHeldError,
} from '../domain/errors.js';
import type { EvaluationSettings } from '../domain/evaluation-timings.js';
import type { ExtraTime } from '../domain/extra-time-kinds.js';
import { AttemptNavigationUseCase } from './attempt-navigation.use-case.js';
import { FakeAttemptRepository } from './testing/fake-attempt-repository.js';
import { FakeSessionRepository, frozenQuestionOf, sessionOf } from './testing/fake-repositories.js';

const T0 = 1_700_000_000_000;
const LINEAR: EvaluationSettings = { timing: 'global', globalTimeLimit: 600, allowGoBack: false };
const FREE: EvaluationSettings = { timing: 'global', globalTimeLimit: 600, allowGoBack: true };
const PER_QUESTION: EvaluationSettings = { timing: 'per_question', globalTimeLimit: null, allowGoBack: false };

async function build(settings: EvaluationSettings, extraTime: ExtraTime = { kind: 'none' }) {
  const sessions = new FakeSessionRepository();
  sessions.add(sessionOf({
    status: 'en-cours', mode: 'evaluation', rosterId: 'roster-1', evaluation: settings,
    questions: [1, 2, 3].map((rank) => frozenQuestionOf(rank, { id: `sq-${rank}`, timeLimitResolved: settings.timing === 'per_question' ? 20 : null })),
    participants: [{ id: 'p-lucas', participantIndex: 1, name: null, score: 0, joinedAt: new Date(0), memberNames: ['Lucas'] }],
    seats: [{ participantId: 'p-lucas', studentId: 'student-lucas', holderGuestId: 'g-1' }],
  }));
  const attempts = new FakeAttemptRepository(sessions);
  await attempts.start({
    participantId: 'p-lucas', startedAt: new Date(T0),
    deadlineAt: settings.timing === 'global' ? new Date(T0 + 600_000) : null, extraTime,
  });
  let now = T0;
  const useCase = new AttemptNavigationUseCase(sessions, attempts, () => now);
  return { sessions, attempts, useCase, at: (ms: number) => { now = T0 + ms; } };
}

const LUCAS = { sessionId: 'session-1', participantId: 'p-lucas', guestId: 'g-1' };
const frise = (view: { questions: readonly { sessionQuestionId: string; seen: boolean; answered: boolean; flagged: boolean; current: boolean }[] }) =>
  view.questions.map((q) => `${q.sessionQuestionId}:${q.seen ? 'seen' : '-'}${q.answered ? ',answered' : ''}${q.flagged ? ',flagged' : ''}${q.current ? ',current' : ''}`);

/** Spec of step 2, E5: a linear copy, one question at a time, in the teacher's order. */
describe('AttemptNavigationUseCase, linear copy', () => {
  it('opens the first question, then moves on, leaving the skipped one unanswered', async () => {
    const { useCase, at } = await build(LINEAR);
    const first = await useCase.next({ ...LUCAS, fromQuestionId: null });
    expect(first.current?.question.id).toBe('sq-1');
    expect(first.remainingMs).toBe(600_000);

    at(5_000);
    const second = await useCase.next({ ...LUCAS, fromQuestionId: 'sq-1' });
    expect(second.current?.question.id).toBe('sq-2');
    expect(frise(second)).toEqual(['sq-1:seen', 'sq-2:seen,current', 'sq-3:-']);
    expect(second.remainingMs).toBe(595_000);
  });

  it('gives each question its own deadline under a per-question timing, accommodation included', async () => {
    const { useCase, at } = await build(PER_QUESTION, { kind: 'one_third' });
    await useCase.next({ ...LUCAS, fromQuestionId: null });
    at(10_000);
    expect((await useCase.view(LUCAS)).remainingMs).toBe(16_667);
  });

  it('moves past a question whose own time ran out, without anyone closing it', async () => {
    const { useCase, at } = await build(PER_QUESTION);
    await useCase.next({ ...LUCAS, fromQuestionId: null });
    at(25_000);
    expect((await useCase.view(LUCAS)).current).toBeNull();
    expect((await useCase.next({ ...LUCAS, fromQuestionId: 'sq-1' })).current?.question.id).toBe('sq-2');
  });

  it('closes the last question and opens nothing, until the copy is handed in', async () => {
    const { useCase } = await build(LINEAR);
    for (const leaving of [null, 'sq-1', 'sq-2', 'sq-3']) await useCase.next({ ...LUCAS, fromQuestionId: leaving });
    const end = await useCase.view(LUCAS);
    expect(end.current).toBeNull();
    expect(end.closure).toEqual({ kind: 'open' });
    expect(frise(end)).toEqual(['sq-1:seen', 'sq-2:seen', 'sq-3:seen']);
  });

  /**
   * Independent review of 18/12: `next` closed whatever was open. A double tap, or a message
   * replayed on reconnection, skipped a question for good. It names the question it leaves now.
   */
  it('moves on once for a double tap: a « next » that names a question already left does nothing', async () => {
    const { useCase } = await build(LINEAR);
    await useCase.next({ ...LUCAS, fromQuestionId: null });
    await useCase.next({ ...LUCAS, fromQuestionId: null });
    await useCase.next({ ...LUCAS, fromQuestionId: 'sq-1' });
    const replayed = await useCase.next({ ...LUCAS, fromQuestionId: 'sq-1' });
    expect(replayed.current?.question.id).toBe('sq-2');
    expect(frise(replayed)).toEqual(['sq-1:seen', 'sq-2:seen,current', 'sq-3:-']);
  });

  /** Independent review of 18/12: a question that ran out while the student was away left no way forward. */
  it('catches a linear copy up past a question that ran out while the student was away', async () => {
    const { useCase, at } = await build(PER_QUESTION);
    await useCase.next({ ...LUCAS, fromQuestionId: null });
    at(25_000);
    expect((await useCase.catchUp(LUCAS)).current?.question.id).toBe('sq-2');
    at(26_000);
    expect((await useCase.catchUp(LUCAS)).current?.question.id).toBe('sq-2');
  });

  it('catches up nothing before the first question, nor on a copy that goes back', async () => {
    const linear = await build(LINEAR);
    expect((await linear.useCase.catchUp(LUCAS)).current).toBeNull();
    const free = await build(FREE);
    expect((await free.useCase.catchUp(LUCAS)).current).toBeNull();
  });

  it('refuses going to a question or flagging it without going back', async () => {
    const { useCase } = await build(LINEAR);
    await useCase.next({ ...LUCAS, fromQuestionId: null });
    await expect(useCase.show({ ...LUCAS, sessionQuestionId: 'sq-3' })).rejects.toThrow(GestureNotAllowedError);
    await expect(useCase.flag({ ...LUCAS, sessionQuestionId: 'sq-1', flagged: true })).rejects.toThrow(GestureNotAllowedError);
  });
});

/** E5: with going back, the frise is navigable and a question can be marked « à revoir ». */
describe('AttemptNavigationUseCase, going back', () => {
  /** The student marks the question on screen: the view stays on it, the screen must not jump elsewhere. */
  it('shows any question in any order, and marks one to come back to', async () => {
    const { useCase, at } = await build(FREE);
    await useCase.show({ ...LUCAS, sessionQuestionId: 'sq-2' });
    at(1_000);
    await useCase.show({ ...LUCAS, sessionQuestionId: 'sq-1' });
    const flagged = await useCase.flag({ ...LUCAS, sessionQuestionId: 'sq-2', flagged: true });
    expect(frise(flagged)).toEqual(['sq-1:seen', 'sq-2:seen,flagged,current', 'sq-3:-']);

    const back = await useCase.show({ ...LUCAS, sessionQuestionId: 'sq-2' });
    expect(back.current?.question.id).toBe('sq-2');
  });

  it('refuses a question of another session, and the linear « next »', async () => {
    const { useCase } = await build(FREE);
    await expect(useCase.show({ ...LUCAS, sessionQuestionId: 'sq-elsewhere' })).rejects.toThrow(QuestionNotFoundError);
    await expect(useCase.next({ ...LUCAS, fromQuestionId: null })).rejects.toThrow(GestureNotAllowedError);
  });

  it('flags only a question already shown', async () => {
    const { useCase } = await build(FREE);
    await expect(useCase.flag({ ...LUCAS, sessionQuestionId: 'sq-3', flagged: true })).rejects.toThrow(QuestionNotFoundError);
  });
});

/** E6 and E8: handing in, closed copies, and what the view never says. */
describe('AttemptNavigationUseCase, closing and the view', () => {
  it('hands the copy in, and a second hand-in returns it as it is', async () => {
    const { useCase, at } = await build(FREE);
    at(60_000);
    expect((await useCase.submit(LUCAS)).closure).toEqual({ kind: 'closed', reason: 'submitted' });
    at(70_000);
    expect((await useCase.submit(LUCAS)).closure).toEqual({ kind: 'closed', reason: 'submitted' });
  });

  it('refuses every gesture but the hand-in on a closed copy', async () => {
    const { useCase, at } = await build(FREE);
    at(600_001);
    await expect(useCase.show({ ...LUCAS, sessionQuestionId: 'sq-1' })).rejects.toThrow(AttemptClosedError);
    await expect(useCase.flag({ ...LUCAS, sessionQuestionId: 'sq-1', flagged: true })).rejects.toThrow(AttemptClosedError);
    const view = await useCase.submit(LUCAS);
    expect([view.closure, view.current, view.remainingMs]).toEqual([{ kind: 'closed', reason: 'expired' }, null, 0]);
  });

  it('closes every copy when the teacher ends the evaluation', async () => {
    const { sessions, useCase } = await build(FREE);
    await sessions.setStatus('session-1', 'terminee');
    expect((await useCase.view(LUCAS)).closure).toEqual({ kind: 'closed', reason: 'finished' });
  });

  it('gives back the student its own saved answer, never whether it is right', async () => {
    const { sessions, useCase } = await build(LINEAR);
    await useCase.next({ ...LUCAS, fromQuestionId: null });
    await sessions.rewriteAnswer({
      sessionQuestionId: 'sq-1', participantId: 'p-lucas', authorGuestId: 'g-1',
      optionId: 'o-juste-1', value: null, isCorrect: true, elapsedMs: 900, points: 1,
    }, { seatHolder: 'g-1' });
    const view = await useCase.view(LUCAS);
    expect(view.current?.answer).toEqual({ optionId: 'o-juste-1', value: null });
    expect(frise(view)).toEqual(['sq-1:seen,answered,current', 'sq-2:-', 'sq-3:-']);
  });

  it('refuses without a copy, and for a device that does not hold the name', async () => {
    const { useCase } = await build(FREE);
    await expect(useCase.view({ ...LUCAS, guestId: 'g-other' })).rejects.toThrow(SeatNotHeldError);
    const sessions = new FakeSessionRepository();
    sessions.add(sessionOf({
      status: 'en-cours', mode: 'evaluation', rosterId: 'roster-1', evaluation: FREE,
      participants: [{ id: 'p-lucas', participantIndex: 1, name: null, score: 0, joinedAt: new Date(0), memberNames: ['Lucas'] }],
      seats: [{ participantId: 'p-lucas', studentId: 'student-lucas', holderGuestId: 'g-1' }],
    }));
    const empty = new AttemptNavigationUseCase(sessions, new FakeAttemptRepository(sessions), () => T0);
    await expect(empty.view(LUCAS)).rejects.toThrow(AttemptNotFoundError);
  });
});
