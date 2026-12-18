import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { ensureTestPostgres, resetTestDatabase, seedTenant } from '@quetzal/core/testing/index';
import { getTenantScopedPrisma, tenantStore } from '@quetzal/core';
import {
  GuestAlreadySeatedError,
  ParticipantIndexTakenError,
  SeatNotHeldError,
  StudentAlreadyHeldError,
} from '../domain/errors.js';
import type { FrozenQuestion } from '../domain/ports/session.repository.js';
import { PrismaQuestionBankRepository } from './prisma-question-bank.repository.js';
import { PrismaRosterRepository } from './prisma-roster.repository.js';
import { PrismaSessionRepository } from './prisma-session.repository.js';

/** The scoped client, to leave the half-done release that a failure between its two writes would leave. */
function raw() {
  return getTenantScopedPrisma() as unknown as {
    quiz_Participant: { updateMany(args: unknown): Promise<unknown> };
  };
}

function inTenant<T>(tenantId: string, userId: string, fn: () => Promise<T>): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    tenantStore.run({ tenantId, userId, requestId: 'test' }, () => fn().then(resolve, reject));
  });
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

/** A session linked to a roster of two students, Lucas and Léa. */
async function rosterSession(ownerId: string) {
  const deck = await new PrismaQuestionBankRepository().create({ name: 'Vocabulaire', isTemplate: false, createdBy: ownerId, questions: [] });
  const rosters = new PrismaRosterRepository();
  const roster = await rosters.create({ name: 'Seconde B', createdBy: ownerId });
  const none = { kind: 'none' } as const;
  const lucas = await rosters.addStudent(roster.id, { firstName: 'Lucas', lastName: 'M.', nameKey: 'lucas m.', extraTime: none });
  const lea = await rosters.addStudent(roster.id, { firstName: 'Léa', lastName: null, nameKey: 'lea', extraTime: none });
  const repo = new PrismaSessionRepository();
  const session = await repo.create({
    deckId: deck.id,
    mode: 'controle',
    maxParticipants: 60,
    defaultTimeLimit: null,
    guestLocale: null,
    joinCode: 'LIST0001',
    createdBy: ownerId,
    rosterId: roster.id,
  });
  return { repo, session, rosterId: roster.id, lucasId: lucas.id, leaId: lea.id };
}

describe('PrismaSessionRepository, séance liée à une classe (intégration)', () => {
  beforeAll(async () => { await ensureTestPostgres(); });
  beforeEach(async () => { await resetTestDatabase(); });

  it('crée une séance liée et la relit avec sa classe, sans siège', async () => {
    const { tenantId, ownerId } = await seedTenant();

    await inTenant(tenantId, ownerId, async () => {
      const { repo, session, rosterId } = await rosterSession(ownerId);
      const reread = await repo.findById(session.id);
      expect(reread?.rosterId).toBe(rosterId);
      expect(reread?.seats).toEqual([]);
    });
  });

  it('assoit un élève avec l appareil qui tient son nom', async () => {
    const { tenantId, ownerId } = await seedTenant();

    await inTenant(tenantId, ownerId, async () => {
      const { repo, session, lucasId } = await rosterSession(ownerId);

      const participant = await repo.seatStudent({
        sessionId: session.id, participantIndex: 1, studentId: lucasId, guestId: 'guest-1', displayName: 'Lucas M.',
      });

      const reread = await repo.findById(session.id);
      expect(reread?.seats).toEqual([{ participantId: participant.id, studentId: lucasId, holderGuestId: 'guest-1' }]);
      expect(reread?.participants[0]?.memberNames).toEqual(['Lucas M.']);
      expect((await repo.findParticipantByGuest({ sessionId: session.id, guestId: 'guest-1' }))?.id).toBe(participant.id);
    });
  });

  it('refuse par la base un second siège pour le même élève, et un rang déjà pris', async () => {
    const { tenantId, ownerId } = await seedTenant();

    await inTenant(tenantId, ownerId, async () => {
      const { repo, session, lucasId, leaId } = await rosterSession(ownerId);
      await repo.seatStudent({ sessionId: session.id, participantIndex: 1, studentId: lucasId, guestId: 'guest-1', displayName: 'Lucas M.' });

      await expect(repo.seatStudent({
        sessionId: session.id, participantIndex: 2, studentId: lucasId, guestId: 'guest-2', displayName: 'Lucas M.',
      })).rejects.toThrow(StudentAlreadyHeldError);
      await expect(repo.seatStudent({
        sessionId: session.id, participantIndex: 1, studentId: leaId, guestId: 'guest-2', displayName: 'Léa',
      })).rejects.toThrow(ParticipantIndexTakenError);
    });
  });

  it('libère un nom : l appareil n est plus retrouvé, la place et ses réponses restent', async () => {
    const { tenantId, ownerId } = await seedTenant();

    await inTenant(tenantId, ownerId, async () => {
      const { repo, session, lucasId } = await rosterSession(ownerId);
      const participant = await repo.seatStudent({
        sessionId: session.id, participantIndex: 1, studentId: lucasId, guestId: 'guest-1', displayName: 'Lucas M.',
      });
      await repo.demarrer(session.id, [FROZEN]);
      const question = (await repo.findById(session.id))?.questions[0];
      await repo.enregistrerReponse({
        sessionQuestionId: question?.id ?? '', participantId: participant.id, authorGuestId: 'guest-1',
        optionId: 'o-1', value: null, isCorrect: true, elapsedMs: 900, points: 1,
      }, { seatHolder: null });

      await repo.releaseStudentSeat({ participantId: participant.id, holderGuestId: 'guest-1' });

      const reread = await repo.findById(session.id);
      expect(reread?.seats).toEqual([{ participantId: participant.id, studentId: lucasId, holderGuestId: null }]);
      expect(reread?.participants[0]?.memberNames).toEqual([]);
      expect(await repo.findParticipantByGuest({ sessionId: session.id, guestId: 'guest-1' })).toBeNull();
      expect(await repo.allAnswers(session.id)).toHaveLength(1);
    });
  });

  it('rend un nom libéré à un nouvel appareil, et refuse un nom tenu', async () => {
    const { tenantId, ownerId } = await seedTenant();

    await inTenant(tenantId, ownerId, async () => {
      const { repo, session, lucasId } = await rosterSession(ownerId);
      const participant = await repo.seatStudent({
        sessionId: session.id, participantIndex: 1, studentId: lucasId, guestId: 'guest-old', displayName: 'Lucas M.',
      });
      expect(await repo.takeStudentSeat({ participantId: participant.id, guestId: 'guest-new', displayName: 'Lucas M.' })).toBe(false);

      await repo.releaseStudentSeat({ participantId: participant.id, holderGuestId: 'guest-old' });
      expect(await repo.takeStudentSeat({ participantId: participant.id, guestId: 'guest-new', displayName: 'Lucas M.' })).toBe(true);

      const reread = await repo.findById(session.id);
      expect(reread?.seats[0]?.holderGuestId).toBe('guest-new');
      expect(reread?.participants[0]?.memberNames).toEqual(['Lucas M.']);
      expect((await repo.findParticipantByGuest({ sessionId: session.id, guestId: 'guest-new' }))?.id).toBe(participant.id);
    });
  });

  it('ne rend un nom libéré qu à un seul de deux appareils arrivés en même temps', async () => {
    const { tenantId, ownerId } = await seedTenant();

    await inTenant(tenantId, ownerId, async () => {
      const { repo, session, lucasId } = await rosterSession(ownerId);
      const participant = await repo.seatStudent({
        sessionId: session.id, participantIndex: 1, studentId: lucasId, guestId: 'guest-old', displayName: 'Lucas M.',
      });
      await repo.releaseStudentSeat({ participantId: participant.id, holderGuestId: 'guest-old' });

      const outcomes = await Promise.all([
        repo.takeStudentSeat({ participantId: participant.id, guestId: 'guest-a', displayName: 'Lucas M.' }),
        repo.takeStudentSeat({ participantId: participant.id, guestId: 'guest-b', displayName: 'Lucas M.' }),
      ]);

      expect(outcomes.filter(Boolean)).toHaveLength(1);
      expect((await repo.findById(session.id))?.participants[0]?.memberNames).toEqual(['Lucas M.']);
    });
  });

  /** Relecture indépendante du 17/12 : la règle « un appareil, un nom » ne vivait que dans une lecture. */
  it('refuse par la base qu un appareil tienne deux noms, même en deux écritures simultanées', async () => {
    const { tenantId, ownerId } = await seedTenant();

    await inTenant(tenantId, ownerId, async () => {
      const { repo, session, lucasId, leaId } = await rosterSession(ownerId);

      const outcomes = await Promise.allSettled([
        repo.seatStudent({ sessionId: session.id, participantIndex: 1, studentId: lucasId, guestId: 'guest-1', displayName: 'Lucas M.' }),
        repo.seatStudent({ sessionId: session.id, participantIndex: 2, studentId: leaId, guestId: 'guest-1', displayName: 'Léa' }),
      ]);

      expect(outcomes.filter((o) => o.status === 'fulfilled')).toHaveLength(1);
      const refused = outcomes.find((o) => o.status === 'rejected');
      expect(refused?.status === 'rejected' && refused.reason).toBeInstanceOf(GuestAlreadySeatedError);
      expect((await repo.findById(session.id))?.seats.filter((seat) => seat.holderGuestId === 'guest-1')).toHaveLength(1);
    });
  });

  it('refuse par la base qu un appareil qui tient un nom en reprenne un second, libéré', async () => {
    const { tenantId, ownerId } = await seedTenant();

    await inTenant(tenantId, ownerId, async () => {
      const { repo, session, lucasId, leaId } = await rosterSession(ownerId);
      const lucas = await repo.seatStudent({
        sessionId: session.id, participantIndex: 1, studentId: lucasId, guestId: 'guest-old', displayName: 'Lucas M.',
      });
      await repo.releaseStudentSeat({ participantId: lucas.id, holderGuestId: 'guest-old' });
      await repo.seatStudent({ sessionId: session.id, participantIndex: 2, studentId: leaId, guestId: 'guest-1', displayName: 'Léa' });

      await expect(repo.takeStudentSeat({ participantId: lucas.id, guestId: 'guest-1', displayName: 'Lucas M.' }))
        .rejects.toThrow(GuestAlreadySeatedError);
      expect((await repo.findById(session.id))?.seats.find((seat) => seat.participantId === lucas.id)?.holderGuestId).toBeNull();
    });
  });

  /** Relecture du 17/12 : un double clic sur « Libérer » ne doit pas évincer l'appareil qui a repris le nom entre-temps. */
  it('ne laisse pas une libération périmée évincer le nouvel appareil ni effacer son membre', async () => {
    const { tenantId, ownerId } = await seedTenant();

    await inTenant(tenantId, ownerId, async () => {
      const { repo, session, lucasId } = await rosterSession(ownerId);
      const lucas = await repo.seatStudent({
        sessionId: session.id, participantIndex: 1, studentId: lucasId, guestId: 'guest-old', displayName: 'Lucas M.',
      });
      expect(await repo.releaseStudentSeat({ participantId: lucas.id, holderGuestId: 'guest-old' })).toBe(true);
      await repo.takeStudentSeat({ participantId: lucas.id, guestId: 'guest-new', displayName: 'Lucas M.' });

      expect(await repo.releaseStudentSeat({ participantId: lucas.id, holderGuestId: 'guest-old' })).toBe(false);

      const reread = await repo.findById(session.id);
      expect(reread?.seats[0]?.holderGuestId).toBe('guest-new');
      expect(reread?.participants[0]?.memberNames).toEqual(['Lucas M.']);
    });
  });

  /** Seconde relecture du 17/12 : une panne entre les deux écritures de la libération laisse le membre. */
  it('rend le nom à l appareil qui le tenait, même si une libération à moitié faite a laissé son membre', async () => {
    const { tenantId, ownerId } = await seedTenant();

    await inTenant(tenantId, ownerId, async () => {
      const { repo, session, lucasId } = await rosterSession(ownerId);
      const lucas = await repo.seatStudent({
        sessionId: session.id, participantIndex: 1, studentId: lucasId, guestId: 'guest-1', displayName: 'Lucas M.',
      });
      await raw().quiz_Participant.updateMany({ where: { id: lucas.id }, data: { holderGuestId: null } });

      expect(await repo.takeStudentSeat({ participantId: lucas.id, guestId: 'guest-1', displayName: 'Lucas M.' })).toBe(true);
      expect((await repo.findById(session.id))?.participants[0]?.memberNames).toEqual(['Lucas M.']);
    });
  });

  /**
   * Spec of step 2, E10, the known limit of step 1 (L7): the holder check and the answer write were
   * two steps. A release holds the participant's row, uncommitted, while the former device answers.
   */
  it('refuses the answer of a device whose name is released while the answer waits', async () => {
    const { tenantId, ownerId } = await seedTenant();

    await inTenant(tenantId, ownerId, async () => {
      const { repo, session, lucasId } = await rosterSession(ownerId);
      const lucas = await repo.seatStudent({
        sessionId: session.id, participantIndex: 1, studentId: lucasId, guestId: 'guest-1', displayName: 'Lucas M.',
      });
      await repo.demarrer(session.id, [FROZEN]);
      const questionId = (await repo.findById(session.id))?.questions[0]?.id ?? 'missing';
      await repo.openQuestion({ sessionQuestionId: questionId, openedAt: new Date(), deadlineAt: null });

      let locked = (): void => undefined;
      const isLocked = new Promise<void>((resolve) => { locked = resolve; });
      let commit = (): void => undefined;
      const mayCommit = new Promise<void>((resolve) => { commit = resolve; });
      const release = getTenantScopedPrisma().$transaction(async (tx) => {
        await tx.quiz_Participant.updateMany({ where: { id: lucas.id, holderGuestId: 'guest-1' }, data: { holderGuestId: null } });
        locked();
        await mayCommit;
      });
      await isLocked;

      const answer = repo.enregistrerReponse(
        {
          sessionQuestionId: questionId, participantId: lucas.id, authorGuestId: 'guest-1',
          optionId: 'o-1', value: null, isCorrect: true, elapsedMs: 1000, points: 1,
        },
        { seatHolder: 'guest-1' });
      const outcome = answer.then(() => 'written', (err: unknown) => err);
      await new Promise((resolve) => setTimeout(resolve, 300));
      commit();
      await release;

      expect(await outcome).toBeInstanceOf(SeatNotHeldError);
      expect(await repo.answersFor(questionId)).toEqual([]);
    });
  });
});

/** Spec of step 2, E9: the seat key, kept as a hash, lets a reloaded device take its name back. */
describe('PrismaSessionRepository, seat keys (integration)', () => {
  beforeAll(async () => { await ensureTestPostgres(); });
  beforeEach(async () => { await resetTestDatabase(); });

  async function seatedLucas(ownerId: string) {
    const { repo, session, lucasId, leaId } = await rosterSession(ownerId);
    const lucas = await repo.seatStudent({
      sessionId: session.id, participantIndex: 1, studentId: lucasId, guestId: 'guest-1', displayName: 'Lucas M.',
    });
    return { repo, sessionId: session.id, lucas, lucasId, leaId };
  }

  it('keys the holder seat only, finds the seat by its key, and a release clears it', async () => {
    const { tenantId, ownerId } = await seedTenant();
    await inTenant(tenantId, ownerId, async () => {
      const { repo, sessionId, lucas, lucasId } = await seatedLucas(ownerId);
      expect(await repo.setSeatKeyHash({ participantId: lucas.id, holderGuestId: 'guest-other', seatKeyHash: 'a'.repeat(64) })).toBe(false);
      expect(await repo.setSeatKeyHash({ participantId: lucas.id, holderGuestId: 'guest-1', seatKeyHash: 'b'.repeat(64) })).toBe(true);
      expect(await repo.findSeatByKeyHash({ sessionId, seatKeyHash: 'b'.repeat(64) }))
        .toEqual({ participantId: lucas.id, studentId: lucasId, holderGuestId: 'guest-1' });
      expect(await repo.findSeatByKeyHash({ sessionId, seatKeyHash: 'a'.repeat(64) })).toBeNull();

      await repo.releaseStudentSeat({ participantId: lucas.id, holderGuestId: 'guest-1' });
      expect(await repo.findSeatByKeyHash({ sessionId, seatKeyHash: 'b'.repeat(64) })).toBeNull();
    });
  });

  it('passes the seat to the new device, renews the key, and swaps the member', async () => {
    const { tenantId, ownerId } = await seedTenant();
    await inTenant(tenantId, ownerId, async () => {
      const { repo, sessionId, lucas } = await seatedLucas(ownerId);
      await repo.setSeatKeyHash({ participantId: lucas.id, holderGuestId: 'guest-1', seatKeyHash: 'b'.repeat(64) });

      const resumed = await repo.resumeSeat({
        participantId: lucas.id, seatKeyHash: 'b'.repeat(64), guestId: 'guest-2', newSeatKeyHash: 'c'.repeat(64), displayName: 'Lucas M.',
      });

      expect(resumed).toEqual({ formerHolderGuestId: 'guest-1' });
      expect((await repo.findById(sessionId))?.seats).toEqual([expect.objectContaining({ holderGuestId: 'guest-2' })]);
      expect(await repo.findSeatByKeyHash({ sessionId, seatKeyHash: 'b'.repeat(64) })).toBeNull();
      expect(await repo.findSeatByKeyHash({ sessionId, seatKeyHash: 'c'.repeat(64) })).not.toBeNull();
      expect(await repo.findParticipantByGuest({ sessionId, guestId: 'guest-1' })).toBeNull();
      expect((await repo.findParticipantByGuest({ sessionId, guestId: 'guest-2' }))?.id).toBe(lucas.id);
    });
  });

  it('lets one device win when two resume with the same key', async () => {
    const { tenantId, ownerId } = await seedTenant();
    await inTenant(tenantId, ownerId, async () => {
      const { repo, lucas } = await seatedLucas(ownerId);
      await repo.setSeatKeyHash({ participantId: lucas.id, holderGuestId: 'guest-1', seatKeyHash: 'b'.repeat(64) });
      const resume = (guestId: string, hash: string) => repo.resumeSeat({
        participantId: lucas.id, seatKeyHash: 'b'.repeat(64), guestId, newSeatKeyHash: hash, displayName: 'Lucas M.',
      });

      const outcomes = await Promise.all([resume('guest-2', 'c'.repeat(64)), resume('guest-3', 'd'.repeat(64))]);

      expect(outcomes.filter((outcome) => outcome !== null)).toHaveLength(1);
    });
  });

  it('refuses a device that already holds another name', async () => {
    const { tenantId, ownerId } = await seedTenant();
    await inTenant(tenantId, ownerId, async () => {
      const { repo, sessionId, lucas, leaId } = await seatedLucas(ownerId);
      await repo.seatStudent({ sessionId, participantIndex: 2, studentId: leaId, guestId: 'guest-lea', displayName: 'Léa' });
      await repo.setSeatKeyHash({ participantId: lucas.id, holderGuestId: 'guest-1', seatKeyHash: 'b'.repeat(64) });

      await expect(repo.resumeSeat({
        participantId: lucas.id, seatKeyHash: 'b'.repeat(64), guestId: 'guest-lea', newSeatKeyHash: 'c'.repeat(64), displayName: 'Lucas M.',
      })).rejects.toBeInstanceOf(GuestAlreadySeatedError);
    });
  });
});
