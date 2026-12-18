import { describe, it, expect } from 'vitest';
import {
  EvaluationNotRunningError,
  NotAnEvaluationError,
  SeatNotHeldError,
  SessionNotFoundError,
} from '../domain/errors.js';
import type { EvaluationSettings } from '../domain/evaluation-timings.js';
import type { ExtraTime } from '../domain/extra-time-kinds.js';
import type { Session } from '../domain/ports/session.repository.js';
import { StartAttemptUseCase } from './start-attempt.use-case.js';
import { FakeAttemptRepository } from './testing/fake-attempt-repository.js';
import { FakeSessionRepository, sessionOf } from './testing/fake-repositories.js';
import { FakeRosterRepository } from './testing/fake-roster-repository.js';

const T0 = 1_700_000_000_000;
const GLOBAL: EvaluationSettings = { timing: 'global', globalTimeLimit: 600, allowGoBack: true };

async function build(options: { extraTime?: ExtraTime; session?: Partial<Session> } = {}) {
  const sessions = new FakeSessionRepository();
  const rosters = new FakeRosterRepository();
  const attempts = new FakeAttemptRepository(sessions);
  const rosterId = (await rosters.create({ name: 'Seconde B', createdBy: 'u-1' })).id;
  const lucas = await rosters.addStudent(rosterId, {
    firstName: 'Lucas', lastName: null, nameKey: 'lucas', extraTime: options.extraTime ?? { kind: 'none' },
  });
  sessions.add(sessionOf({
    status: 'en-cours', mode: 'evaluation', rosterId, evaluation: GLOBAL,
    participants: [{ id: 'p-lucas', participantIndex: 1, name: null, score: 0, joinedAt: new Date(0), memberNames: ['Lucas'] }],
    seats: [{ participantId: 'p-lucas', studentId: lucas.id, holderGuestId: 'g-1' }],
    ...options.session,
  }));
  let now = T0;
  const useCase = new StartAttemptUseCase(sessions, rosters, attempts, () => now);
  return { useCase, attempts, at: (ms: number) => { now = T0 + ms; } };
}

const LUCAS = { sessionId: 'session-1', participantId: 'p-lucas', guestId: 'g-1' };

/** Spec of step 2, E4: the student's clock starts on « Commencer », frozen there. */
describe('StartAttemptUseCase', () => {
  it('starts the copy with the accommodation copied from the student, and the global deadline', async () => {
    const { useCase } = await build({ extraTime: { kind: 'one_third' } });
    const copy = await useCase.execute(LUCAS);
    expect(copy).toMatchObject({
      participantId: 'p-lucas', startedAt: new Date(T0), deadlineAt: new Date(T0 + 800_000),
      extraTime: { kind: 'one_third' }, submittedAt: null,
    });
  });

  it('gives a late student all of their time', async () => {
    const { useCase, at } = await build();
    at(600_000);
    expect((await useCase.execute(LUCAS)).deadlineAt).toEqual(new Date(T0 + 1_200_000));
  });

  it('sets no global deadline without a limit or under a per-question timing', async () => {
    for (const evaluation of [
      { timing: 'none', globalTimeLimit: null, allowGoBack: false },
      { timing: 'per_question', globalTimeLimit: null, allowGoBack: false },
    ] as const) {
      const { useCase } = await build({ session: { evaluation } });
      expect((await useCase.execute(LUCAS)).deadlineAt).toBeNull();
    }
  });

  it('returns the copy already started, its clock untouched', async () => {
    const { useCase, at } = await build();
    const first = await useCase.execute(LUCAS);
    at(30_000);
    expect(await useCase.execute(LUCAS)).toEqual(first);
  });

  it('refuses before the teacher launched the evaluation, and after it ended', async () => {
    for (const status of ['ouverte', 'terminee'] as const) {
      const { useCase, attempts } = await build({ session: { status } });
      await expect(useCase.execute(LUCAS)).rejects.toThrow(EvaluationNotRunningError);
      expect(await attempts.findByParticipant('p-lucas')).toBeNull();
    }
  });

  it('refuses a session that is not an evaluation, and an unknown one', async () => {
    const { useCase } = await build({ session: { mode: 'controle', evaluation: null } });
    await expect(useCase.execute(LUCAS)).rejects.toThrow(NotAnEvaluationError);
    await expect(useCase.execute({ ...LUCAS, sessionId: 'nowhere' })).rejects.toThrow(SessionNotFoundError);
  });

  it('refuses a device that does not hold the name', async () => {
    const { useCase, attempts } = await build();
    await expect(useCase.execute({ ...LUCAS, guestId: 'g-other' })).rejects.toThrow(SeatNotHeldError);
    expect(await attempts.findByParticipant('p-lucas')).toBeNull();
  });
});
