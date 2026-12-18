import { describe, it, expect } from 'vitest';
import { Prisma } from '@quetzal/db';
import { InvalidQuestionShapeError, SessionNotFoundError } from '../domain/errors.js';
import { lireSession, manqueLaSession, violeLUnicite, type LigneSession } from './prisma-session.repository.js';

const ligne = (overrides: Partial<LigneSession> = {}): LigneSession => ({
  id: 's-1',
  deckId: 'b-1',
  rosterId: null,
  mode: 'defi',
  status: 'ouverte',
  maxParticipants: 6,
  joinCode: 'ABCD1234',
  defaultTimeLimit: 20,
  evaluationTiming: null,
  globalTimeLimit: null,
  allowGoBack: false,
  guestLocale: null,
  finishedAt: null,
  questions: [],
  participants: [],
  ...overrides,
});

const violation = (code: string, target: unknown) =>
  new Prisma.PrismaClientKnownRequestError('violation', { code, clientVersion: 'test', meta: { target } });

/**
 * La CHECK de la base precede ces gardes : une vraie base ne peut pas porter de
 * valeur inconnue, donc ils ne se prouvent qu'ici. Ils restent le dernier
 * rempart si la base et le code se desynchronisent.
 */
describe('lireSession', () => {
  it('leve une erreur de domaine sur un statut inconnu', () => {
    expect(() => lireSession(ligne({ status: 'archivee' }))).toThrow(SessionNotFoundError);
  });

  it('leve une erreur de domaine sur un mode inconnu', () => {
    expect(() => lireSession(ligne({ mode: 'tournoi' }))).toThrow(SessionNotFoundError);
  });

  /** Spec of step 2, § 5: an evaluation carries its settings, any other session none. */
  it('reads the settings of an evaluation, and none for another mode', () => {
    const evaluation = lireSession(ligne({ mode: 'evaluation', evaluationTiming: 'global', globalTimeLimit: 600, allowGoBack: true }));
    expect(evaluation.evaluation).toEqual({ timing: 'global', globalTimeLimit: 600, allowGoBack: true });
    expect(lireSession(ligne()).evaluation).toBeNull();
  });

  it('raises a domain error on an unknown timing', () => {
    expect(() => lireSession(ligne({ mode: 'evaluation', evaluationTiming: 'libre' }))).toThrow(SessionNotFoundError);
  });

  /** E6: a copy closes when its session ends, with the grace after that instant. */
  it('reads when the session ended', () => {
    const end = new Date(1_700_000_000_000);
    expect(lireSession(ligne({ status: 'terminee', finishedAt: end })).finishedAt).toEqual(end);
    expect(lireSession(ligne()).finishedAt).toBeNull();
  });

  it('leve une erreur de domaine sur un mode de reponse inconnu', () => {
    const question = {
      id: 'sq-1', rank: 1, questionId: 'q-1', prompt: 'p', imageId: null, imageAlt: null,
      answerMode: 'dessin', timeLimitResolved: 20, accentsSensibles: true, casseSensible: false,
      options: [], acceptedAnswers: [], openedAt: null, deadlineAt: null, closedAt: null,
    };
    expect(() => lireSession(ligne({ questions: [question] }))).toThrow(InvalidQuestionShapeError);
  });

  it('rend une ligne saine sans la modifier', () => {
    const session = lireSession(ligne());
    expect(session.status).toBe('ouverte');
    expect(session.mode).toBe('defi');
  });
});

describe('violeLUnicite', () => {
  it('reconnait la contrainte visee', () => {
    expect(violeLUnicite(violation('P2002', ['joinCode', 'tenantId']), 'joinCode')).toBe(true);
  });

  it('ne deguise pas une autre violation d unicite', () => {
    expect(violeLUnicite(violation('P2002', ['id', 'tenantId']), 'joinCode')).toBe(false);
  });

  it('exige tous les champs de la contrainte visee', () => {
    const err = violation('P2002', ['sessionId', 'rank', 'tenantId']);
    expect(violeLUnicite(err, 'sessionQuestionId', 'participantId')).toBe(false);
  });

  it('ignore une erreur qui n est pas une violation d unicite', () => {
    expect(violeLUnicite(violation('P2003', ['joinCode']), 'joinCode')).toBe(false);
    expect(violeLUnicite(new Error('panne'), 'joinCode')).toBe(false);
  });

  it('ne traduit pas une cible illisible', () => {
    expect(violeLUnicite(violation('P2002', 'Quiz_Session_joinCode_tenantId_key'), 'joinCode')).toBe(false);
  });
});

describe('manqueLaSession', () => {
  const introuvable = (modelName: unknown) =>
    new Prisma.PrismaClientKnownRequestError('introuvable', {
      code: 'P2025', clientVersion: 'test', meta: { modelName, cause: 'No record was found' },
    });

  it('reconnait la seance introuvable d une ecriture imbriquee', () => {
    expect(manqueLaSession(introuvable('Quiz_Session'))).toBe(true);
  });

  it('ne deguise pas une ligne introuvable d un autre modele', () => {
    expect(manqueLaSession(introuvable('Quiz_SessionQuestion'))).toBe(false);
    expect(manqueLaSession(introuvable(undefined))).toBe(false);
  });

  it('ignore une erreur qui n est pas une ligne introuvable', () => {
    expect(manqueLaSession(violation('P2002', ['sessionQuestionId', 'participantId', 'tenantId']))).toBe(false);
    expect(manqueLaSession(new Error('panne'))).toBe(false);
  });
});
