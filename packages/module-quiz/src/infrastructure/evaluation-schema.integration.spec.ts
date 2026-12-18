import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { ensureTestPostgres, resetTestDatabase, seedTenant } from '@quetzal/core/testing/index';
import { getTenantScopedPrisma, tenantStore } from '@quetzal/core';
import { newId } from '@quetzal/db';
import type { FrozenQuestion } from '../domain/ports/session.repository.js';
import { PrismaQuestionBankRepository } from './prisma-question-bank.repository.js';
import { PrismaSessionRepository } from './prisma-session.repository.js';

function inTenant<T>(tenantId: string, userId: string, fn: () => Promise<T>): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    tenantStore.run({ tenantId, userId, requestId: 'test' }, () => fn().then(resolve, reject));
  });
}

interface Writer {
  create(args: unknown): Promise<{ id: string }>;
  deleteMany(args: unknown): Promise<{ count: number }>;
  count(args?: unknown): Promise<number>;
}

/** The raw tables, so that each constraint meets the write it must refuse. */
function db() {
  return getTenantScopedPrisma() as unknown as {
    quiz_Session: Writer;
    quiz_Participant: Writer;
    quiz_Attempt: Writer;
    quiz_AttemptQuestion: Writer;
  };
}

const FROZEN: Omit<FrozenQuestion, 'id'> = {
  rank: 1,
  questionId: 'q-origin',
  prompt: '¿Cómo se dice « chaise » ?',
  imageId: null,
  imageAlt: null,
  answerMode: 'choix',
  timeLimitResolved: null,
  regles: { accentsSensibles: true, casseSensible: false },
  options: [
    { id: 'o-1', rank: 1, label: 'la silla', imageId: null, imageAlt: null, isCorrect: true },
    { id: 'o-2', rank: 2, label: 'la mesa', imageId: null, imageAlt: null, isCorrect: false },
  ],
  acceptedAnswers: [],
  openedAt: null,
  deadlineAt: null,
  closedAt: null,
};

let codes = 0;

function session(ownerId: string, fields: Record<string, unknown>) {
  codes += 1;
  return db().quiz_Session.create({
    data: {
      id: newId(), mode: 'evaluation', maxParticipants: 60, joinCode: `EVAL${String(codes).padStart(4, '0')}`,
      createdBy: ownerId, evaluationTiming: 'none', ...fields,
    },
  });
}

/** A started evaluation with one seated participant. */
async function startedWithParticipant(ownerId: string) {
  const deck = await new PrismaQuestionBankRepository().create({ name: 'Vocabulaire', isTemplate: false, createdBy: ownerId, questions: [] });
  const { id } = await session(ownerId, { deckId: deck.id });
  const repo = new PrismaSessionRepository();
  await repo.demarrer(id, [FROZEN]);
  const participant = await repo.ajouterParticipant({ sessionId: id, participantIndex: 1, guestId: 'g-1', displayName: 'Lucas' });
  const questionId = (await repo.findById(id))?.questions[0]?.id ?? 'missing';
  return { sessionId: id, participantId: participant.id, questionId };
}

function attempt(participantId: string, fields: Record<string, unknown> = {}) {
  return db().quiz_Attempt.create({
    data: { id: newId(), participantId, startedAt: new Date(), extraTimeKind: 'none', ...fields },
  });
}

/** Spec of step 2, § 5: the database is the last guard of the settings and of the copies. */
describe('the evaluation tables and their constraints (integration)', () => {
  beforeAll(async () => { await ensureTestPostgres(); });
  beforeEach(async () => { await resetTestDatabase(); });

  it('accepts an evaluation under each timing, going back only where it may', async () => {
    const { tenantId, ownerId } = await seedTenant();
    await inTenant(tenantId, ownerId, async () => {
      await session(ownerId, { evaluationTiming: 'none', allowGoBack: true });
      await session(ownerId, { evaluationTiming: 'per_question' });
      await session(ownerId, { evaluationTiming: 'global', globalTimeLimit: 600, allowGoBack: true });
      expect(await db().quiz_Session.count()).toBe(3);
    });
  });

  it('ties the timing to the evaluation mode', async () => {
    const { tenantId, ownerId } = await seedTenant();
    await inTenant(tenantId, ownerId, async () => {
      await expect(session(ownerId, { evaluationTiming: null })).rejects.toThrow(/Quiz_Session_evaluationTiming_check/);
      await expect(session(ownerId, { mode: 'defi' })).rejects.toThrow(/Quiz_Session_evaluationTiming_check/);
      await expect(session(ownerId, { evaluationTiming: 'free' })).rejects.toThrow(/Quiz_Session_evaluationTiming_check/);
    });
  });

  it('sets a global time limit exactly under the global timing, within its bounds', async () => {
    const { tenantId, ownerId } = await seedTenant();
    await inTenant(tenantId, ownerId, async () => {
      const refused = /Quiz_Session_globalTimeLimit_check/;
      await expect(session(ownerId, { evaluationTiming: 'global' })).rejects.toThrow(refused);
      await expect(session(ownerId, { evaluationTiming: 'none', globalTimeLimit: 600 })).rejects.toThrow(refused);
      await expect(session(ownerId, { evaluationTiming: 'global', globalTimeLimit: 59 })).rejects.toThrow(refused);
      await expect(session(ownerId, { evaluationTiming: 'global', globalTimeLimit: 14_401 })).rejects.toThrow(refused);
      await expect(session(ownerId, { mode: 'controle', evaluationTiming: null, globalTimeLimit: 600 })).rejects.toThrow(refused);
    });
  });

  it('never allows going back under a per-question timing, nor outside an evaluation', async () => {
    const { tenantId, ownerId } = await seedTenant();
    await inTenant(tenantId, ownerId, async () => {
      const refused = /Quiz_Session_allowGoBack_check/;
      await expect(session(ownerId, { evaluationTiming: 'per_question', allowGoBack: true })).rejects.toThrow(refused);
      await expect(session(ownerId, { mode: 'controle', evaluationTiming: null, allowGoBack: true })).rejects.toThrow(refused);
    });
  });

  it('keeps one copy per participant, with a frozen accommodation that holds the roster rules', async () => {
    const { tenantId, ownerId } = await seedTenant();
    await inTenant(tenantId, ownerId, async () => {
      const { participantId } = await startedWithParticipant(ownerId);
      await expect(attempt(participantId, { extraTimeKind: 'double' })).rejects.toThrow(/Quiz_Attempt_extraTimeKind_check/);
      await expect(attempt(participantId, { extraTimeKind: 'custom' })).rejects.toThrow(/Quiz_Attempt_extraTimePercent_check/);
      await expect(attempt(participantId, { extraTimePercent: 50 })).rejects.toThrow(/Quiz_Attempt_extraTimePercent_check/);
      await attempt(participantId, { extraTimeKind: 'custom', extraTimePercent: 50 });
      await expect(attempt(participantId)).rejects.toThrow(/Unique constraint/);
    });
  });

  it('lets the session repository write an evaluation and read its settings back', async () => {
    const { tenantId, ownerId } = await seedTenant();
    await inTenant(tenantId, ownerId, async () => {
      const deck = await new PrismaQuestionBankRepository().create({ name: 'Vocabulaire', isTemplate: false, createdBy: ownerId, questions: [] });
      const repo = new PrismaSessionRepository();
      const created = await repo.create({
        deckId: deck.id, mode: 'evaluation', maxParticipants: 60, defaultTimeLimit: null, guestLocale: null,
        joinCode: 'EVALREAD', createdBy: ownerId,
        evaluation: { timing: 'global', globalTimeLimit: 1_800, allowGoBack: true },
      });
      expect(created.evaluation).toEqual({ timing: 'global', globalTimeLimit: 1_800, allowGoBack: true });
      expect((await repo.findById(created.id))?.evaluation).toEqual(created.evaluation);
    });
  });

  it('keeps one line per question seen, and removes the copy with its participant', async () => {
    const { tenantId, ownerId } = await seedTenant();
    await inTenant(tenantId, ownerId, async () => {
      const { participantId, questionId } = await startedWithParticipant(ownerId);
      const copy = await attempt(participantId);
      const seen = () => db().quiz_AttemptQuestion.create({
        data: { id: newId(), attemptId: copy.id, sessionQuestionId: questionId, openedAt: new Date() },
      });
      await seen();
      await expect(seen()).rejects.toThrow(/Unique constraint/);

      await db().quiz_Participant.deleteMany({ where: { id: participantId } });
      expect([await db().quiz_Attempt.count(), await db().quiz_AttemptQuestion.count()]).toEqual([0, 0]);
    });
  });
});
