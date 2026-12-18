import { Injectable } from '@nestjs/common';
import { newId, Prisma } from '@quetzal/db';
import { getCurrentTenant, getTenantScopedPrisma } from '@quetzal/core';
import { isAnswerMode } from '../domain/answer-mode.js';
import { isEvaluationTiming, type EvaluationSettings } from '../domain/evaluation-timings.js';
import { isSessionMode } from '../domain/session-mode.js';
import { isSessionStatus } from '../domain/session-status.js';
import {
  InvalidQuestionShapeError,
  JoinCodeAlreadyUsedError,
  ParticipantIndexTakenError,
  GuestAlreadySeatedError,
  ParticipantNotFoundError,
  SeatNotHeldError,
  SessionNotFoundError,
  StudentAlreadyHeldError,
} from '../domain/errors.js';
import type { QuestionOption } from '../domain/ports/question-bank.repository.js';
import type {
  AnswerRow,
  FrozenQuestion,
  NewAnswer,
  Participant,
  Session,
  SessionRepository,
  StudentSeat,
} from '../domain/ports/session.repository.js';
import type { SessionStatus } from '../domain/session-status.js';

const VIOLATION_UNICITE = 'P2002';
const LIGNE_INTROUVABLE = 'P2025';

/**
 * Chaque table de la séance porte deux contraintes d'unicité : la clé
 * `(id, tenantId)` et celle qui a un sens métier. Seule la seconde est un geste
 * répété qu'on traduit ; une violation de la clé est une vraie panne et doit
 * remonter telle quelle. Prisma nomme les champs violés dans `meta.target`
 * (mesuré contre Postgres : `["joinCode","tenantId"]`).
 */
export function violeLUnicite(err: unknown, ...champs: readonly string[]): boolean {
  if (!(err instanceof Prisma.PrismaClientKnownRequestError) || err.code !== VIOLATION_UNICITE) return false;
  const cible = err.meta?.['target'];
  if (!Array.isArray(cible)) return false;
  return champs.every((champ) => cible.includes(champ));
}

/** L'ordre d'arrivée, celui de la doublure ; l'id (UUID v7) départage deux lignes de la même microseconde. */
const PAR_ARRIVEE = [{ createdAt: 'asc' as const }, { id: 'asc' as const }];

/**
 * Une ligne absente (ou d'un autre locataire) fait échouer une écriture imbriquée
 * en P2025, modèle nommé dans `meta.modelName` (mesuré contre Postgres). Toute
 * autre P2025 est une panne.
 */
export function manqueLaSession(err: unknown): boolean {
  return manque(err, 'Quiz_Session');
}

function manque(err: unknown, modele: string): boolean {
  return err instanceof Prisma.PrismaClientKnownRequestError
    && err.code === LIGNE_INTROUVABLE
    && err.meta?.['modelName'] === modele;
}

const COLONNES_REPONSE = {
  id: true,
  sessionQuestionId: true,
  participantId: true,
  authorGuestId: true,
  optionId: true,
  value: true,
  isCorrect: true,
  elapsedMs: true,
  points: true,
} as const;

interface LigneMembre { guestId: string; displayName: string }
interface LigneParticipant {
  id: string; participantIndex: number; name: string | null; score: number;
  studentId: string | null; holderGuestId: string | null;
  createdAt: Date;
  members: LigneMembre[];
}
interface LigneQuestion {
  id: string; rank: number; questionId: string; prompt: string;
  imageId: string | null; imageAlt: string | null; answerMode: string;
  timeLimitResolved: number | null;
  accentsSensibles: boolean; casseSensible: boolean;
  options: unknown; acceptedAnswers: unknown;
  openedAt: Date | null; deadlineAt: Date | null; closedAt: Date | null;
}
export interface LigneSession {
  id: string; deckId: string | null; rosterId: string | null; mode: string; status: string;
  maxParticipants: number; joinCode: string;
  defaultTimeLimit: number | null;
  evaluationTiming: string | null; globalTimeLimit: number | null; allowGoBack: boolean;
  guestLocale: string | null; finishedAt: Date | null;
  questions: LigneQuestion[]; participants: LigneParticipant[];
}

function lireEvaluation(ligne: LigneSession): EvaluationSettings | null {
  if (ligne.mode !== 'evaluation') return null;
  if (ligne.evaluationTiming === null || !isEvaluationTiming(ligne.evaluationTiming)) {
    throw new SessionNotFoundError(`${ligne.id} (réglage inconnu : ${String(ligne.evaluationTiming)})`);
  }
  return { timing: ligne.evaluationTiming, globalTimeLimit: ligne.globalTimeLimit, allowGoBack: ligne.allowGoBack };
}

/**
 * Les propositions figées sont relues d'un `Json`, donc `unknown`. Narrowé
 * sans `as` (CLAUDE.md §14) : une ligne mal formée en base ne doit pas
 * devenir une question injouable en silence.
 */
function lireOptions(valeur: unknown): readonly QuestionOption[] {
  if (!Array.isArray(valeur)) return [];
  const options: QuestionOption[] = [];
  for (const brut of valeur) {
    if (typeof brut !== 'object' || brut === null) continue;
    if (!('id' in brut) || typeof brut.id !== 'string') continue;
    if (!('rank' in brut) || typeof brut.rank !== 'number') continue;
    options.push({
      id: brut.id,
      rank: brut.rank,
      label: 'label' in brut && typeof brut.label === 'string' ? brut.label : null,
      imageId: 'imageId' in brut && typeof brut.imageId === 'string' ? brut.imageId : null,
      imageAlt: 'imageAlt' in brut && typeof brut.imageAlt === 'string' ? brut.imageAlt : null,
      isCorrect: 'isCorrect' in brut && brut.isCorrect === true,
    });
  }
  return options.sort((a, b) => a.rank - b.rank);
}

function lireChaines(valeur: unknown): readonly string[] {
  if (!Array.isArray(valeur)) return [];
  return valeur.filter((v): v is string => typeof v === 'string');
}

function lireQuestion(ligne: LigneQuestion): FrozenQuestion {
  if (!isAnswerMode(ligne.answerMode)) {
    throw new InvalidQuestionShapeError('choix', `mode inconnu en base : ${ligne.answerMode}`);
  }
  return {
    id: ligne.id,
    rank: ligne.rank,
    questionId: ligne.questionId,
    prompt: ligne.prompt,
    imageId: ligne.imageId,
    imageAlt: ligne.imageAlt,
    answerMode: ligne.answerMode,
    timeLimitResolved: ligne.timeLimitResolved,
    regles: {
      accentsSensibles: ligne.accentsSensibles,
      casseSensible: ligne.casseSensible,
    },
    options: lireOptions(ligne.options),
    acceptedAnswers: lireChaines(ligne.acceptedAnswers),
    openedAt: ligne.openedAt,
    deadlineAt: ligne.deadlineAt,
    closedAt: ligne.closedAt,
  };
}

function lireParticipant(ligne: LigneParticipant): Participant {
  return {
    id: ligne.id,
    participantIndex: ligne.participantIndex,
    name: ligne.name,
    score: ligne.score,
    memberNames: ligne.members.map((m) => m.displayName),
    joinedAt: ligne.createdAt,
  };
}

function seatsOf(participants: readonly LigneParticipant[]): StudentSeat[] {
  return [...participants]
    .sort((a, b) => a.participantIndex - b.participantIndex)
    .flatMap((p) => (p.studentId === null ? [] : [{ participantId: p.id, studentId: p.studentId, holderGuestId: p.holderGuestId }]));
}

function ligneFigee(q: Omit<FrozenQuestion, 'id'>) {
  return {
    id: newId(),
    rank: q.rank,
    questionId: q.questionId,
    prompt: q.prompt,
    imageId: q.imageId,
    imageAlt: q.imageAlt,
    answerMode: q.answerMode,
    timeLimitResolved: q.timeLimitResolved,
    accentsSensibles: q.regles.accentsSensibles,
    casseSensible: q.regles.casseSensible,
    options: q.options,
    acceptedAnswers: q.acceptedAnswers,
  };
}

export function lireSession(ligne: LigneSession): Session {
  if (!isSessionMode(ligne.mode)) {
    throw new SessionNotFoundError(`${ligne.id} (mode inconnu : ${ligne.mode})`);
  }
  if (!isSessionStatus(ligne.status)) {
    throw new SessionNotFoundError(`${ligne.id} (statut inconnu : ${ligne.status})`);
  }
  return {
    id: ligne.id,
    deckId: ligne.deckId,
    rosterId: ligne.rosterId,
    seats: seatsOf(ligne.participants),
    mode: ligne.mode,
    status: ligne.status,
    maxParticipants: ligne.maxParticipants,
    joinCode: ligne.joinCode,
    defaultTimeLimit: ligne.defaultTimeLimit,
    evaluation: lireEvaluation(ligne),
    guestLocale: ligne.guestLocale,
    finishedAt: ligne.finishedAt,
    // Trié ici en plus de l'`orderBy` : sans ORDER BY, Postgres ne garantit
    // aucun ordre. Mesuré le 13/11, retirer les deux gardes des questions ne
    // fait rougir aucun test : l'index unique (sessionId, rank) rend l'ordre
    // aujourd'hui, ce qui n'est pas un contrat. Ne pas en retirer un sur la foi
    // d'un test vert.
    questions: [...ligne.questions]
      .sort((a, b) => a.rank - b.rank)
      .map(lireQuestion),
    participants: [...ligne.participants]
      .sort((a, b) => a.participantIndex - b.participantIndex)
      .map(lireParticipant),
  };
}

/** What a transaction of this repository writes: an answer (E10), or a resumed seat (E9). */
interface AnswerWrites {
  quiz_Participant: {
    findFirst(args: unknown): Promise<{ holderGuestId: string | null } | null>;
    updateMany(args: unknown): Promise<{ count: number }>;
  };
  quiz_Member: { create(args: unknown): Promise<unknown>; deleteMany(args: unknown): Promise<unknown> };
  quiz_Answer: {
    create(args: unknown): Promise<AnswerRow>;
    findFirst(args: unknown): Promise<AnswerRow | null>;
    updateMany(args: unknown): Promise<{ count: number }>;
  };
}

/**
 * ⛔ Spec of step 2, E10: the first write of an answer is conditional on the holder, and it takes the
 * participant's row lock. A release writes the same row, so it either waits for this answer, or this
 * answer finds the holder changed. A read followed by a write would let the answer of a released
 * device in. Two writes of one participant wait for each other the same way.
 */
async function lockHeldSeat(
  tx: AnswerWrites,
  participantId: string,
  condition: { seatHolder: string | null },
  data: Record<string, unknown>): Promise<void> {
  const held = await tx.quiz_Participant.updateMany({
    where: { id: participantId, ...(condition.seatHolder === null ? {} : { holderGuestId: condition.seatHolder }) },
    data,
  });
  if (held.count === 0) {
    throw condition.seatHolder === null ? new ParticipantNotFoundError(participantId) : new SeatNotHeldError(participantId);
  }
}

/**
 * ⛔ `findFirst` et les variantes `*Many`, jamais `findUnique` ni `update` :
 * les tables ont une clé composite `@@id([id, tenantId])` et l'extension de
 * cloisonnement fusionne `tenantId` à plat dans les `*Many`. Même raison que
 * dans les dépôts du loto.
 */
@Injectable()
export class PrismaSessionRepository implements SessionRepository {
  private get prisma() {
    return getTenantScopedPrisma() as unknown as {
      quiz_Session: {
        findMany(args?: unknown): Promise<LigneSession[]>;
        findFirst(args: unknown): Promise<LigneSession | null>;
        create(args: unknown): Promise<{ id: string }>;
        update(args: unknown): Promise<unknown>;
        updateMany(args: unknown): Promise<unknown>;
      };
      quiz_SessionQuestion: {
        updateMany(args: unknown): Promise<unknown>;
      };
      quiz_Participant: {
        findFirst(args: unknown): Promise<LigneParticipant | null>;
        create(args: unknown): Promise<LigneParticipant>;
        updateMany(args: unknown): Promise<{ count: number }>;
      };
      quiz_Answer: { findMany(args: unknown): Promise<AnswerRow[]> };
      quiz_Member: { create(args: unknown): Promise<unknown>; deleteMany(args: unknown): Promise<unknown> };
      $transaction<T>(write: (tx: AnswerWrites) => Promise<T>): Promise<T>;
    };
  }

  private get inclusion() {
    return {
      questions: { orderBy: { rank: 'asc' as const } },
      participants: {
        orderBy: { participantIndex: 'asc' as const },
        include: { members: { orderBy: PAR_ARRIVEE } },
      },
    };
  }

  async create(input: {
    deckId: string;
    mode: Session['mode'];
    maxParticipants: number;
    defaultTimeLimit: number | null;
    guestLocale: string | null;
    joinCode: string;
    createdBy: string;
    rosterId?: string;
    evaluation?: EvaluationSettings;
  }): Promise<Session> {
    const id = newId();
    try {
      await this.creerLigne(id, input);
    } catch (err) {
      if (violeLUnicite(err, 'joinCode')) throw new JoinCodeAlreadyUsedError(input.joinCode);
      throw err;
    }
    const relue = await this.findById(id);
    // Jamais un cast sur un `null` : introuvable juste après création signale un
    // cloisonnement mal posé, ce qu'un cast masquerait.
    if (relue === null) throw new SessionNotFoundError(id);
    return relue;
  }

  private async creerLigne(id: string, input: Parameters<SessionRepository['create']>[0]): Promise<void> {
    await this.prisma.quiz_Session.create({
      data: {
        id,
        deckId: input.deckId,
        mode: input.mode,
        status: 'brouillon',
        maxParticipants: input.maxParticipants,
        defaultTimeLimit: input.defaultTimeLimit,
        guestLocale: input.guestLocale,
        joinCode: input.joinCode,
        createdBy: input.createdBy,
        rosterId: input.rosterId ?? null,
        evaluationTiming: input.evaluation?.timing ?? null,
        globalTimeLimit: input.evaluation?.globalTimeLimit ?? null,
        allowGoBack: input.evaluation?.allowGoBack ?? false,
      },
    });
  }

  async findById(sessionId: string): Promise<Session | null> {
    const ligne = await this.prisma.quiz_Session.findFirst({
      where: { id: sessionId },
      include: this.inclusion,
    });
    return ligne === null ? null : lireSession(ligne);
  }

  async findByJoinCode(joinCode: string): Promise<Session | null> {
    const ligne = await this.prisma.quiz_Session.findFirst({
      where: { joinCode },
      include: this.inclusion,
    });
    return ligne === null ? null : lireSession(ligne);
  }

  async list(): Promise<readonly Session[]> {
    const lignes = await this.prisma.quiz_Session.findMany({
      orderBy: { createdAt: 'desc' },
      include: this.inclusion,
    });
    return lignes.map(lireSession);
  }

  async setStatus(sessionId: string, status: SessionStatus): Promise<void> {
    const horodatage =
      status === 'en-cours' ? { startedAt: new Date() }
      : status === 'terminee' ? { finishedAt: new Date() }
      : {};
    await this.prisma.quiz_Session.updateMany({
      where: { id: sessionId },
      data: { status, ...horodatage },
    });
  }

  /**
   * Une seule écriture imbriquée depuis la séance, donc transactionnelle : le
   * statut et les questions passent ensemble ou pas du tout. Les questions
   * héritent `sessionId` et `tenantId` par la clé étrangère composite.
   */
  async demarrer(
    sessionId: string,
    questions: readonly Omit<FrozenQuestion, 'id'>[]): Promise<void> {
    try {
      await this.prisma.quiz_Session.update({
        where: { id_tenantId: { id: sessionId, tenantId: getCurrentTenant().tenantId } },
        data: {
          status: 'en-cours',
          startedAt: new Date(),
          questions: { createMany: { data: questions.map(ligneFigee) } },
        },
        select: { id: true },
      });
    } catch (err) {
      if (manqueLaSession(err)) throw new SessionNotFoundError(sessionId);
      throw err;
    }
  }

  async openQuestion(input: {
    sessionQuestionId: string;
    openedAt: Date;
    deadlineAt: Date | null;
  }): Promise<void> {
    await this.prisma.quiz_SessionQuestion.updateMany({
      where: { id: input.sessionQuestionId },
      data: { openedAt: input.openedAt, deadlineAt: input.deadlineAt },
    });
  }

  async closeQuestion(input: { sessionQuestionId: string; closedAt: Date }): Promise<void> {
    await this.prisma.quiz_SessionQuestion.updateMany({
      where: { id: input.sessionQuestionId },
      data: { closedAt: input.closedAt },
    });
  }

  /**
   * Écriture imbriquée : Prisma la rend transactionnelle, et le membre hérite
   * le `tenantId` du participant par la clé étrangère composite (l'extension
   * de cloisonnement ne touche que le premier niveau).
   */
  async ajouterParticipant(input: {
    sessionId: string;
    participantIndex: number;
    guestId: string;
    displayName: string;
  }): Promise<Participant> {
    try {
      const ligne = await this.prisma.quiz_Participant.create({
        data: {
          id: newId(),
          sessionId: input.sessionId,
          participantIndex: input.participantIndex,
          members: {
            create: { id: newId(), guestId: input.guestId, displayName: input.displayName },
          },
        },
        include: { members: { orderBy: PAR_ARRIVEE } },
      });
      return lireParticipant(ligne);
    } catch (err) {
      if (violeLUnicite(err, 'sessionId', 'participantIndex')) {
        throw new ParticipantIndexTakenError(input.participantIndex);
      }
      throw err;
    }
  }

  async seatStudent(input: {
    sessionId: string;
    participantIndex: number;
    studentId: string;
    guestId: string;
    displayName: string;
  }): Promise<Participant> {
    try {
      const ligne = await this.prisma.quiz_Participant.create({
        data: {
          id: newId(),
          sessionId: input.sessionId,
          participantIndex: input.participantIndex,
          studentId: input.studentId,
          holderGuestId: input.guestId,
          members: {
            create: { id: newId(), guestId: input.guestId, displayName: input.displayName },
          },
        },
        include: { members: { orderBy: PAR_ARRIVEE } },
      });
      return lireParticipant(ligne);
    } catch (err) {
      if (violeLUnicite(err, 'sessionId', 'studentId')) throw new StudentAlreadyHeldError(input.studentId);
      if (violeLUnicite(err, 'sessionId', 'holderGuestId')) throw new GuestAlreadySeatedError(input.studentId);
      if (violeLUnicite(err, 'sessionId', 'participantIndex')) throw new ParticipantIndexTakenError(input.participantIndex);
      throw err;
    }
  }

  /**
   * ⛔ The conditional write IS the lock: of two devices taking a released name at once, the database
   * lets one `holderGuestId: null` match. The member follows, for `findParticipantByGuest`.
   */
  async takeStudentSeat(input: { participantId: string; guestId: string; displayName: string }): Promise<boolean> {
    let count: number;
    try {
      ({ count } = await this.prisma.quiz_Participant.updateMany({
        where: { id: input.participantId, holderGuestId: null, studentId: { not: null } },
        data: { holderGuestId: input.guestId },
      }));
    } catch (err) {
      if (violeLUnicite(err, 'sessionId', 'holderGuestId')) throw new GuestAlreadySeatedError(input.participantId);
      throw err;
    }
    if (count === 0) return false;
    // A release cut between its two writes leaves the former holder's member: the same device taking
    // the name back would otherwise hit `@@unique([participantId, guestId, tenantId])`.
    await this.prisma.quiz_Member.deleteMany({ where: { participantId: input.participantId, guestId: input.guestId } });
    await this.prisma.quiz_Member.create({
      data: { id: newId(), participantId: input.participantId, guestId: input.guestId, displayName: input.displayName },
    });
    return true;
  }

  /**
   * ⛔ Conditional on the holder that was read: a stale release (a double click) matches nothing once
   * the name changed hands. Only that holder's member goes, never the new device's. The holder is
   * emptied BEFORE: should the second write fail, `JoinSessionUseCase.enter` already keeps it out.
   */
  async releaseStudentSeat(input: { participantId: string; holderGuestId: string }): Promise<boolean> {
    const { count } = await this.prisma.quiz_Participant.updateMany({
      where: { id: input.participantId, holderGuestId: input.holderGuestId, studentId: { not: null } },
      data: { holderGuestId: null, seatKeyHash: null },
    });
    if (count === 0) return false;
    await this.prisma.quiz_Member.deleteMany({
      where: { participantId: input.participantId, guestId: input.holderGuestId },
    });
    return true;
  }

  async setSeatKeyHash(input: { participantId: string; holderGuestId: string; seatKeyHash: string }): Promise<boolean> {
    const { count } = await this.prisma.quiz_Participant.updateMany({
      where: { id: input.participantId, holderGuestId: input.holderGuestId, studentId: { not: null } },
      data: { seatKeyHash: input.seatKeyHash },
    });
    return count > 0;
  }

  async findSeatByKeyHash(input: { sessionId: string; seatKeyHash: string }): Promise<StudentSeat | null> {
    const ligne = await this.prisma.quiz_Participant.findFirst({
      where: { sessionId: input.sessionId, seatKeyHash: input.seatKeyHash, studentId: { not: null } },
      include: { members: { orderBy: PAR_ARRIVEE } },
    });
    if (ligne === null || ligne.studentId === null) return null;
    return { participantId: ligne.id, studentId: ligne.studentId, holderGuestId: ligne.holderGuestId };
  }

  /**
   * ⛔ The conditional write on the key IS the lock: of two devices resuming with one key, the second
   * finds it renewed and gets `null`. A release empties the key with the holder, so a released
   * device never resumes.
   */
  async resumeSeat(input: {
    participantId: string;
    seatKeyHash: string;
    guestId: string;
    newSeatKeyHash: string;
    displayName: string;
  }): Promise<{ formerHolderGuestId: string | null } | null> {
    try {
      return await this.prisma.$transaction(async (tx) => {
        const seat = await tx.quiz_Participant.findFirst({
          where: { id: input.participantId, seatKeyHash: input.seatKeyHash },
          select: { holderGuestId: true },
        });
        if (seat === null) return null;
        const { count } = await tx.quiz_Participant.updateMany({
          where: { id: input.participantId, seatKeyHash: input.seatKeyHash },
          data: { holderGuestId: input.guestId, seatKeyHash: input.newSeatKeyHash },
        });
        if (count === 0) return null;
        const leaving = [seat.holderGuestId, input.guestId].filter((guestId): guestId is string => guestId !== null);
        await tx.quiz_Member.deleteMany({ where: { participantId: input.participantId, guestId: { in: leaving } } });
        await tx.quiz_Member.create({
          data: { id: newId(), participantId: input.participantId, guestId: input.guestId, displayName: input.displayName },
        });
        return { formerHolderGuestId: seat.holderGuestId };
      });
    } catch (err) {
      if (violeLUnicite(err, 'sessionId', 'holderGuestId')) throw new GuestAlreadySeatedError(input.participantId);
      throw err;
    }
  }

  /** Le membre hérite le `tenantId` par l'extension de cloisonnement (premier niveau). */
  async ajouterMembre(input: { participantId: string; guestId: string; displayName: string }): Promise<Participant> {
    await this.prisma.quiz_Member.create({
      data: { id: newId(), participantId: input.participantId, guestId: input.guestId, displayName: input.displayName },
    });
    const ligne = await this.prisma.quiz_Participant.findFirst({
      where: { id: input.participantId },
      include: { members: { orderBy: PAR_ARRIVEE } },
    });
    if (ligne === null) throw new ParticipantNotFoundError(input.participantId);
    return lireParticipant(ligne);
  }

  async findParticipantByGuest(input: {
    sessionId: string;
    guestId: string;
  }): Promise<Participant | null> {
    const ligne = await this.prisma.quiz_Participant.findFirst({
      where: { sessionId: input.sessionId, members: { some: { guestId: input.guestId } } },
      include: { members: { orderBy: PAR_ARRIVEE } },
    });
    return ligne === null ? null : lireParticipant(ligne);
  }

  async renameParticipant(input: { participantId: string; name: string | null }): Promise<void> {
    await this.prisma.quiz_Participant.updateMany({
      where: { id: input.participantId },
      data: { name: input.name },
    });
  }

  /** One transaction: the score and the answer succeed or fail together, under `lockHeldSeat`. */
  async enregistrerReponse(answer: NewAnswer, condition: { seatHolder: string | null }): Promise<AnswerRow | null> {
    try {
      return await this.prisma.$transaction(async (tx) => {
        await lockHeldSeat(tx, answer.participantId, condition, { score: { increment: answer.points } });
        return tx.quiz_Answer.create({ data: { id: newId(), ...answer }, select: COLONNES_REPONSE });
      });
    } catch (err) {
      // ⛔ Rendu `null` et NON laissé remonter : deux doigts sur un téléphone
      // d'élève suffisent à déclencher deux émissions, et un 500 sur un
      // double-appui serait un défaut de produit.
      if (violeLUnicite(err, 'sessionQuestionId', 'participantId')) return null;
      throw err;
    }
  }

  /** The previous points are read under the lock, so that the score moves by the right difference. */
  async rewriteAnswer(answer: NewAnswer, condition: { seatHolder: string | null }): Promise<AnswerRow> {
    const { participantId, sessionQuestionId } = answer;
    return this.prisma.$transaction(async (tx) => {
      await lockHeldSeat(tx, participantId, condition, { updatedAt: new Date() });
      const previous = await tx.quiz_Answer.findFirst({ where: { sessionQuestionId, participantId }, select: COLONNES_REPONSE });
      const row = previous === null
        ? await tx.quiz_Answer.create({ data: { id: newId(), ...answer }, select: COLONNES_REPONSE })
        : await this.overwrite(tx, previous.id, answer);
      const difference = answer.points - (previous?.points ?? 0);
      if (difference !== 0) {
        await tx.quiz_Participant.updateMany({ where: { id: participantId }, data: { score: { increment: difference } } });
      }
      return row;
    });
  }

  private async overwrite(tx: AnswerWrites, answerId: string, answer: NewAnswer): Promise<AnswerRow> {
    const { authorGuestId, optionId, value, isCorrect, elapsedMs, points } = answer;
    await tx.quiz_Answer.updateMany({
      where: { id: answerId },
      data: { authorGuestId, optionId, value, isCorrect, elapsedMs, points, answeredAt: new Date() },
    });
    return { ...answer, id: answerId };
  }

  async answersFor(sessionQuestionId: string): Promise<readonly AnswerRow[]> {
    return this.prisma.quiz_Answer.findMany({
      where: { sessionQuestionId },
      orderBy: PAR_ARRIVEE,
      select: COLONNES_REPONSE,
    });
  }

  async allAnswers(sessionId: string): Promise<readonly AnswerRow[]> {
    return this.prisma.quiz_Answer.findMany({
      where: { sessionQuestion: { sessionId } },
      orderBy: { answeredAt: 'asc' },
      select: COLONNES_REPONSE,
    });
  }
}
