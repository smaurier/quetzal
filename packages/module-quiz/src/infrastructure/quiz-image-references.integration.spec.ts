import { describe, it, expect, beforeAll, beforeEach } from 'vitest';
import { ensureTestPostgres, resetTestDatabase, seedTenant } from '@quetzal/core/testing/index';
import { tenantStore } from '@quetzal/core';
import { PrismaQuestionBankRepository } from './prisma-question-bank.repository.js';
import { PrismaSessionRepository } from './prisma-session.repository.js';
import { QuizImageReferences } from './quiz-image-references.js';
import type { FrozenQuestion } from '../domain/ports/session.repository.js';

function inTenant<T>(tenantId: string, userId: string, fn: () => Promise<T>): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    tenantStore.run({ tenantId, userId, requestId: 'test' }, () => fn().then(resolve, reject));
  });
}

/** Une question figée qui porte une image, et une proposition en image. */
const FIGEE: Omit<FrozenQuestion, 'id'> = {
  rank: 1,
  questionId: 'q-origine',
  prompt: 'Comment dit-on chaise ?',
  imageId: 'empreinte-de-la-question',
  imageAlt: 'Une chaise en bois',
  answerMode: 'choix',
  timeLimitResolved: 20,
  regles: { accentsSensibles: true, casseSensible: false },
  options: [
    { id: 'o-1', rank: 1, label: null, imageId: 'empreinte-de-la-proposition', imageAlt: 'Une chaise', isCorrect: true },
    { id: 'o-2', rank: 2, label: 'la mesa', imageId: null, imageAlt: null, isCorrect: false },
  ],
  acceptedAnswers: [],
  openedAt: null,
  deadlineAt: null,
  closedAt: null,
};

/**
 * Le ramassage efface toute image qu'aucun module ne référence. Une séance
 * FIGE ses questions (D10) : une fois la banque modifiée ou supprimée (la
 * séance lui survit, tâche 6b), seules les questions figées portent encore
 * l'image. Les oublier ici, c'était laisser le ramassage effacer l'image d'une
 * séance en cours, ou celle que son retour montre. Le loto, lui, compte déjà
 * ses cartes figées.
 */
describe('QuizImageReferences (intégration)', () => {
  beforeAll(async () => { await ensureTestPostgres(); });
  beforeEach(async () => { await resetTestDatabase(); });

  it('compte les images des questions figees d une seance, propositions comprises', async () => {
    const { tenantId, ownerId } = await seedTenant();
    const dans = <T>(fn: () => Promise<T>) => inTenant(tenantId, ownerId, fn);
    const banque = await dans(() =>
      new PrismaQuestionBankRepository().create({ name: 'Vocabulaire', isTemplate: false, createdBy: ownerId, questions: [] }));
    const seances = new PrismaSessionRepository();
    const seance = await dans(() => seances.create({
      deckId: banque.id, mode: 'controle', maxParticipants: 6, defaultTimeLimit: null,
      guestLocale: null, joinCode: 'FIGE2001', createdBy: ownerId,
    }));
    await dans(() => seances.demarrer(seance.id, [FIGEE]));

    const references = await dans(() => new QuizImageReferences().referencedImageIds());

    expect(references).toEqual(expect.arrayContaining(['empreinte-de-la-question', 'empreinte-de-la-proposition']));
  });
});
