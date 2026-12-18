import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { ensureTestPostgres, resetTestDatabase, seedTenant } from '@quetzal/core/testing/index';
import { tenantStore } from '@quetzal/core';
import { SeatNotHeldError } from '../domain/errors.js';
import type { FrozenQuestion, NewAnswer } from '../domain/ports/session.repository.js';
import { PrismaAttemptRepository } from './prisma-attempt.repository.js';
import { PrismaQuestionBankRepository } from './prisma-question-bank.repository.js';
import { PrismaRosterRepository } from './prisma-roster.repository.js';
import { PrismaSessionRepository } from './prisma-session.repository.js';

function inTenant<T>(tenantId: string, userId: string, fn: () => Promise<T>): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    tenantStore.run({ tenantId, userId, requestId: 'test' }, () => fn().then(resolve, reject));
  });
}

const T0 = new Date(1_700_000_000_000);
const at = (ms: number) => new Date(T0.getTime() + ms);

function frozen(rank: number): Omit<FrozenQuestion, 'id'> {
  return {
    rank,
    questionId: `q-${rank}`,
    prompt: `Question ${rank}`,
    imageId: null,
    imageAlt: null,
    answerMode: 'choix',
    timeLimitResolved: null,
    regles: { accentsSensibles: true, casseSensible: false },
    options: [
      { id: `o-${rank}-1`, rank: 1, label: 'juste', imageId: null, imageAlt: null, isCorrect: true },
      { id: `o-${rank}-2`, rank: 2, label: 'faux', imageId: null, imageAlt: null, isCorrect: false },
    ],
    acceptedAnswers: [],
    openedAt: null,
    deadlineAt: null,
    closedAt: null,
  };
}

let codes = 0;

/** A started evaluation linked to a class, Lucas seated by guest-1. */
async function evaluationWithLucas(ownerId: string) {
  codes += 1;
  const deck = await new PrismaQuestionBankRepository().create({ name: 'Vocabulaire', isTemplate: false, createdBy: ownerId, questions: [] });
  const rosters = new PrismaRosterRepository();
  const roster = await rosters.create({ name: 'Seconde B', createdBy: ownerId });
  const student = await rosters.addStudent(roster.id, { firstName: 'Lucas', lastName: null, nameKey: 'lucas', extraTime: { kind: 'none' } });
  const sessions = new PrismaSessionRepository();
  const session = await sessions.create({
    deckId: deck.id, mode: 'evaluation', maxParticipants: 60, defaultTimeLimit: null, guestLocale: null,
    joinCode: `ATTEMPT${codes}`, createdBy: ownerId, rosterId: roster.id,
    evaluation: { timing: 'global', globalTimeLimit: 600, allowGoBack: true },
  });
  await sessions.demarrer(session.id, [frozen(1), frozen(2)]);
  const lucas = await sessions.seatStudent({
    sessionId: session.id, participantIndex: 1, studentId: student.id, guestId: 'guest-1', displayName: 'Lucas',
  });
  const questions = (await sessions.findById(session.id))?.questions.map((q) => q.id) ?? [];
  return { sessions, sessionId: session.id, participantId: lucas.id, q1: questions[0] ?? 'missing', q2: questions[1] ?? 'missing' };
}

const answer = (sessionQuestionId: string, participantId: string, isCorrect: boolean): NewAnswer => ({
  sessionQuestionId, participantId, authorGuestId: 'guest-1',
  optionId: isCorrect ? 'o-1-1' : 'o-1-2', value: null, isCorrect, elapsedMs: 1_000, points: isCorrect ? 1 : 0,
});

describe('PrismaAttemptRepository (integration)', () => {
  beforeAll(async () => { await ensureTestPostgres(); });
  beforeEach(async () => { await resetTestDatabase(); });

  it('starts one copy per participant, and a second start returns the first untouched', async () => {
    const { tenantId, ownerId } = await seedTenant();
    await inTenant(tenantId, ownerId, async () => {
      const { participantId } = await evaluationWithLucas(ownerId);
      const repo = new PrismaAttemptRepository();
      const first = await repo.start({ participantId, startedAt: T0, deadlineAt: at(800_000), extraTime: { kind: 'one_third' } });
      const second = await repo.start({ participantId, startedAt: at(5_000), deadlineAt: at(605_000), extraTime: { kind: 'none' } });

      expect(second).toEqual(first);
      expect(await repo.findByParticipant(participantId)).toEqual({
        id: first.id, participantId, startedAt: T0, deadlineAt: at(800_000),
        extraTime: { kind: 'one_third' }, submittedAt: null, seen: [],
      });
    });
  });

  it('keeps the first opening and the first closing of a question, and its flag', async () => {
    const { tenantId, ownerId } = await seedTenant();
    await inTenant(tenantId, ownerId, async () => {
      const { participantId, q1, q2 } = await evaluationWithLucas(ownerId);
      const repo = new PrismaAttemptRepository();
      const copy = await repo.start({ participantId, startedAt: T0, deadlineAt: null, extraTime: { kind: 'custom', percent: 50 } });

      await repo.openQuestion({ attemptId: copy.id, sessionQuestionId: q1, openedAt: at(1_000), deadlineAt: at(31_000) });
      await repo.openQuestion({ attemptId: copy.id, sessionQuestionId: q1, openedAt: at(9_000), deadlineAt: at(39_000) });
      await repo.closeQuestion({ attemptId: copy.id, sessionQuestionId: q1, closedAt: at(4_000) });
      await repo.closeQuestion({ attemptId: copy.id, sessionQuestionId: q1, closedAt: at(8_000) });
      await repo.openQuestion({ attemptId: copy.id, sessionQuestionId: q2, openedAt: at(4_000), deadlineAt: null });
      await repo.setFlag({ attemptId: copy.id, sessionQuestionId: q2, flagged: true });

      expect((await repo.findByParticipant(participantId))?.seen).toEqual([
        { sessionQuestionId: q1, openedAt: at(1_000), deadlineAt: at(31_000), closedAt: at(4_000), flagged: false },
        { sessionQuestionId: q2, openedAt: at(4_000), deadlineAt: null, closedAt: null, flagged: true },
      ]);
    });
  });

  it('hands a copy in once, and keeps the first instant', async () => {
    const { tenantId, ownerId } = await seedTenant();
    await inTenant(tenantId, ownerId, async () => {
      const { participantId } = await evaluationWithLucas(ownerId);
      const repo = new PrismaAttemptRepository();
      const copy = await repo.start({ participantId, startedAt: T0, deadlineAt: null, extraTime: { kind: 'none' } });

      expect(await repo.submit({ attemptId: copy.id, submittedAt: at(60_000) })).toBe(true);
      expect(await repo.submit({ attemptId: copy.id, submittedAt: at(70_000) })).toBe(false);
      expect((await repo.findByParticipant(participantId))?.submittedAt).toEqual(at(60_000));
    });
  });

  it('lists the copies of one session only, and none of another tenant', async () => {
    const a = await seedTenant('A');
    const b = await seedTenant('B');
    const repo = new PrismaAttemptRepository();
    const inA = await inTenant(a.tenantId, a.ownerId, async () => {
      const first = await evaluationWithLucas(a.ownerId);
      const other = await evaluationWithLucas(a.ownerId);
      await repo.start({ participantId: first.participantId, startedAt: T0, deadlineAt: null, extraTime: { kind: 'none' } });
      await repo.start({ participantId: other.participantId, startedAt: T0, deadlineAt: null, extraTime: { kind: 'none' } });
      expect((await repo.listForSession(first.sessionId)).map((copy) => copy.participantId)).toEqual([first.participantId]);
      return first;
    });
    await inTenant(b.tenantId, b.ownerId, async () => {
      expect(await repo.listForSession(inA.sessionId)).toEqual([]);
      expect(await repo.findByParticipant(inA.participantId)).toBeNull();
    });
  });
});

/** Spec of step 2, E7 and E10: an evaluation answer is rewritten, under the holder condition. */
describe('PrismaSessionRepository.rewriteAnswer (integration)', () => {
  beforeAll(async () => { await ensureTestPostgres(); });
  beforeEach(async () => { await resetTestDatabase(); });

  it('rewrites the one answer of a question, and moves the score by the difference', async () => {
    const { tenantId, ownerId } = await seedTenant();
    await inTenant(tenantId, ownerId, async () => {
      const { sessions, sessionId, participantId, q1 } = await evaluationWithLucas(ownerId);
      await sessions.rewriteAnswer(answer(q1, participantId, true), { seatHolder: 'guest-1' });
      const rewritten = await sessions.rewriteAnswer(answer(q1, participantId, false), { seatHolder: 'guest-1' });

      expect(await sessions.answersFor(q1)).toEqual([rewritten]);
      expect(rewritten).toMatchObject({ optionId: 'o-1-2', isCorrect: false, points: 0 });
      expect((await sessions.findById(sessionId))?.participants[0]?.score).toBe(0);
    });
  });

  it('refuses a device that no longer holds the name, without writing', async () => {
    const { tenantId, ownerId } = await seedTenant();
    await inTenant(tenantId, ownerId, async () => {
      const { sessions, participantId, q1 } = await evaluationWithLucas(ownerId);
      await sessions.releaseStudentSeat({ participantId, holderGuestId: 'guest-1' });

      await expect(sessions.rewriteAnswer(answer(q1, participantId, true), { seatHolder: 'guest-1' }))
        .rejects.toBeInstanceOf(SeatNotHeldError);
      expect(await sessions.answersFor(q1)).toEqual([]);
    });
  });

  it('leaves a score that matches the remaining answer when two rewrites race', async () => {
    const { tenantId, ownerId } = await seedTenant();
    await inTenant(tenantId, ownerId, async () => {
      const { sessions, sessionId, participantId, q1 } = await evaluationWithLucas(ownerId);
      for (let round = 0; round < 5; round += 1) {
        await Promise.all([
          sessions.rewriteAnswer(answer(q1, participantId, true), { seatHolder: 'guest-1' }),
          sessions.rewriteAnswer(answer(q1, participantId, false), { seatHolder: 'guest-1' }),
        ]);
        const rows = await sessions.answersFor(q1);
        expect(rows).toHaveLength(1);
        expect((await sessions.findById(sessionId))?.participants[0]?.score).toBe(rows[0]?.points);
      }
    });
  });
});
