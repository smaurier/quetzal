import { describe, it, expect } from 'vitest';
import { FakeAttemptRepository } from './fake-attempt-repository.js';
import { FakeSessionRepository, sessionOf } from './fake-repositories.js';

const T0 = new Date(1_700_000_000_000);
const at = (ms: number) => new Date(T0.getTime() + ms);

async function withTwoSessions() {
  const sessions = new FakeSessionRepository();
  sessions.add(sessionOf({ id: 's-1' }));
  sessions.add(sessionOf({ id: 's-2', joinCode: 'EFGH5678' }));
  const lucas = await sessions.ajouterParticipant({ sessionId: 's-1', participantIndex: 1, guestId: 'g-1', displayName: 'Lucas' });
  const lea = await sessions.ajouterParticipant({ sessionId: 's-2', participantIndex: 1, guestId: 'g-2', displayName: 'Léa' });
  return { repo: new FakeAttemptRepository(sessions), lucas: lucas.id, lea: lea.id };
}

/** The double holds what the database holds (prisma-attempt.repository.integration.spec.ts). */
describe('FakeAttemptRepository', () => {
  it('starts one copy per participant, and a second start returns the first untouched', async () => {
    const { repo, lucas } = await withTwoSessions();
    const first = await repo.start({ participantId: lucas, startedAt: T0, deadlineAt: at(800_000), extraTime: { kind: 'one_third' } });
    expect(await repo.start({ participantId: lucas, startedAt: at(5_000), deadlineAt: null, extraTime: { kind: 'none' } }))
      .toEqual(first);
    expect(await repo.findByParticipant(lucas)).toEqual(first);
    expect(await repo.findByParticipant('nobody')).toBeNull();
  });

  it('keeps the first opening and the first closing of a question, and its flag', async () => {
    const { repo, lucas } = await withTwoSessions();
    const copy = await repo.start({ participantId: lucas, startedAt: T0, deadlineAt: null, extraTime: { kind: 'none' } });
    await repo.openQuestion({ attemptId: copy.id, sessionQuestionId: 'sq-1', openedAt: at(1_000), deadlineAt: at(31_000) });
    await repo.openQuestion({ attemptId: copy.id, sessionQuestionId: 'sq-1', openedAt: at(9_000), deadlineAt: null });
    await repo.closeQuestion({ attemptId: copy.id, sessionQuestionId: 'sq-1', closedAt: at(4_000) });
    await repo.closeQuestion({ attemptId: copy.id, sessionQuestionId: 'sq-1', closedAt: at(8_000) });
    await repo.openQuestion({ attemptId: copy.id, sessionQuestionId: 'sq-2', openedAt: at(4_000), deadlineAt: null });
    await repo.setFlag({ attemptId: copy.id, sessionQuestionId: 'sq-2', flagged: true });

    expect((await repo.findByParticipant(lucas))?.seen).toEqual([
      { sessionQuestionId: 'sq-1', openedAt: at(1_000), deadlineAt: at(31_000), closedAt: at(4_000), flagged: false },
      { sessionQuestionId: 'sq-2', openedAt: at(4_000), deadlineAt: null, closedAt: null, flagged: true },
    ]);
  });

  it('hands a copy in once, and keeps the first instant', async () => {
    const { repo, lucas } = await withTwoSessions();
    const copy = await repo.start({ participantId: lucas, startedAt: T0, deadlineAt: null, extraTime: { kind: 'none' } });
    expect(await repo.submit({ attemptId: copy.id, submittedAt: at(60_000) })).toBe(true);
    expect(await repo.submit({ attemptId: copy.id, submittedAt: at(70_000) })).toBe(false);
    expect((await repo.findByParticipant(lucas))?.submittedAt).toEqual(at(60_000));
  });

  it('lists the copies of one session only', async () => {
    const { repo, lucas, lea } = await withTwoSessions();
    await repo.start({ participantId: lucas, startedAt: T0, deadlineAt: null, extraTime: { kind: 'none' } });
    await repo.start({ participantId: lea, startedAt: T0, deadlineAt: null, extraTime: { kind: 'none' } });
    expect((await repo.listForSession('s-1')).map((copy) => copy.participantId)).toEqual([lucas]);
  });

  it('hands out copies that a caller cannot change in the store', async () => {
    const { repo, lucas } = await withTwoSessions();
    const copy = await repo.start({ participantId: lucas, startedAt: T0, deadlineAt: null, extraTime: { kind: 'none' } });
    (copy as { submittedAt: Date | null }).submittedAt = at(1);
    expect((await repo.findByParticipant(lucas))?.submittedAt).toBeNull();
  });
});
