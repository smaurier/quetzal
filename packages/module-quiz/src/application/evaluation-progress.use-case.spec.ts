import { describe, it, expect } from 'vitest';
import { NotAnEvaluationError } from '../domain/errors.js';
import { EvaluationProgressUseCase } from './evaluation-progress.use-case.js';
import { FakeAttemptRepository } from './testing/fake-attempt-repository.js';
import { FakeSessionRepository, sessionOf } from './testing/fake-repositories.js';

const T0 = 1_700_000_000_000;

/** Spec of step 2, E6: « Terminer » says how many students are still writing. */
describe('EvaluationProgressUseCase', () => {
  it('counts the copies started and still open: not handed in, not run out', async () => {
    const sessions = new FakeSessionRepository();
    const participants = ['p-1', 'p-2', 'p-3', 'p-4'].map((id, index) => ({
      id, participantIndex: index + 1, name: null, score: 0, joinedAt: new Date(0), memberNames: [id],
    }));
    sessions.add(sessionOf({
      status: 'en-cours', mode: 'evaluation', rosterId: 'roster-1', participants,
      evaluation: { timing: 'global', globalTimeLimit: 600, allowGoBack: false },
    }));
    const attempts = new FakeAttemptRepository(sessions);
    const start = (participantId: string, deadlineMs: number) => attempts.start({
      participantId, startedAt: new Date(T0), deadlineAt: new Date(T0 + deadlineMs), extraTime: { kind: 'none' },
    });
    await start('p-1', 600_000);
    const handedIn = await start('p-2', 600_000);
    await attempts.submit({ attemptId: handedIn.id, submittedAt: new Date(T0 + 1_000) });
    await start('p-3', 10_000);

    const useCase = new EvaluationProgressUseCase(sessions, attempts, () => T0 + 20_000);

    expect(await useCase.composing({ sessionId: 'session-1' })).toBe(1);
  });

  it('refuses a session that is not an evaluation', async () => {
    const sessions = new FakeSessionRepository();
    sessions.add(sessionOf({ status: 'en-cours' }));
    const useCase = new EvaluationProgressUseCase(sessions, new FakeAttemptRepository(sessions), () => T0);
    await expect(useCase.composing({ sessionId: 'session-1' })).rejects.toThrow(NotAnEvaluationError);
  });
});
