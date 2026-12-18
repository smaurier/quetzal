import { Injectable } from '@nestjs/common';
import type { EventBus } from '@quetzal/core';
import { emitQuiz } from '@quetzal/core/events/quiz';
import {
  BankNotFoundError,
  EmptyBankError,
  SessionBankDeletedError,
  InvalidSessionTransitionError,
  JoinCodeAlreadyUsedError,
  ParticipantNotFoundError,
  RosterNotFoundError,
  SessionNotFoundError,
  TimeLimitUnresolvableError,
} from '../domain/errors.js';
import { evaluationSettings } from '../domain/evaluation-settings.js';
import type { EvaluationTiming } from '../domain/evaluation-timings.js';
import { resoudreLeDelai } from '../domain/time-limit.js';
import { peutPasserA } from '../domain/session-status.js';
import type { SessionMode } from '../domain/session-mode.js';
import type { SessionStatus } from '../domain/session-status.js';
import type { QuestionBankRepository } from '../domain/ports/question-bank.repository.js';
import type { RosterRepository } from '../domain/ports/roster.repository.js';
import { ROSTER_MAX_STUDENTS } from '../domain/roster.js';
import type { FrozenQuestion, Session, SessionRepository } from '../domain/ports/session.repository.js';

/**
 * ⛔ What the room reads of a student: the name and whether it is taken. Never the extra time, which
 * would tell the whole class about a student's disability.
 */
export interface RosterSeatView {
  readonly studentId: string;
  readonly display: string;
  readonly taken: boolean;
}

export interface VueDeSalle {
  session: Session;
  /** Par participant ; absent vaut zéro. */
  scoresVisibles: ReadonlyMap<string, number>;
  /** `null`: a session without a roster. */
  roster: readonly RosterSeatView[] | null;
}

/**
 * Le score que la salle peut lire : les points des seules questions FERMÉES.
 * Tiré des réponses et jamais par soustraction au score stocké, qui vient
 * d'une autre lecture : une réponse arrivée entre les deux ferait baisser un
 * score, et désignerait qui vient de répondre juste.
 */
export function scoresDesQuestionsFermees(
  questions: readonly FrozenQuestion[],
  reponses: readonly { sessionQuestionId: string; participantId: string; points: number }[]): Map<string, number> {
  const fermees = new Set(questions.filter((q) => q.closedAt !== null).map((q) => q.id));
  const scores = new Map<string, number>();
  for (const r of reponses) {
    if (!fermees.has(r.sessionQuestionId)) continue;
    scores.set(r.participantId, (scores.get(r.participantId) ?? 0) + r.points);
  }
  return scores;
}

const ESSAIS_DE_CODE = 10;
const ALPHABET_CODE = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

/**
 * Huit caractères, sans `I`, `O`, `0` ni `1` : le code est lu sur un
 * vidéoprojecteur et retapé sur un téléphone, et ces quatre-là se confondent.
 * Même raisonnement que le `joinCode` du loto.
 */
function frapperUnCode(): string {
  let code = '';
  for (let i = 0; i < 8; i += 1) {
    code += ALPHABET_CODE[Math.floor(Math.random() * ALPHABET_CODE.length)];
  }
  return code;
}

@Injectable()
export class ManageSessionUseCase {
  constructor(
    private readonly sessions: SessionRepository,
    private readonly banks: QuestionBankRepository,
    private readonly rosters: RosterRepository,
    private readonly eventBus?: EventBus) {}

  async create(input: {
    deckId: string;
    mode: SessionMode;
    maxParticipants: number;
    defaultTimeLimit: number | null;
    guestLocale?: string | null;
    rosterId?: string | null;
    evaluationTiming?: EvaluationTiming | null;
    globalTimeLimit?: number | null;
    allowGoBack?: boolean;
    createdBy: string;
  }): Promise<Session> {
    const banque = await this.banks.findById(input.deckId);
    if (banque === null) throw new BankNotFoundError(input.deckId);
    const rosterId = input.rosterId ?? null;
    if (rosterId !== null && (await this.rosters.findById(rosterId)) === null) throw new RosterNotFoundError(rosterId);
    const evaluation = evaluationSettings({
      mode: input.mode,
      rosterId,
      timing: input.evaluationTiming ?? null,
      globalTimeLimit: input.globalTimeLimit ?? null,
      allowGoBack: input.allowGoBack ?? false,
    });

    // Boucle de réessai plutôt qu'un seul tirage : deux séances qui
    // partageraient un code enverraient deux classes voisines dans la même
    // partie. La collision est improbable, pas impossible.
    for (let essai = 1; ; essai += 1) {
      const joinCode = frapperUnCode();
      try {
        if ((await this.sessions.findByJoinCode(joinCode)) !== null) {
          throw new JoinCodeAlreadyUsedError(joinCode);
        }
        return await this.sessions.create({
          deckId: input.deckId,
          mode: input.mode,
          // Spec L5 : un élève, un participant. Le plafond d'une séance liée est celui d'une classe.
          maxParticipants: rosterId === null ? input.maxParticipants : ROSTER_MAX_STUDENTS,
          defaultTimeLimit: input.defaultTimeLimit,
          guestLocale: input.guestLocale ?? null,
          joinCode,
          createdBy: input.createdBy,
          ...(rosterId === null ? {} : { rosterId }),
          ...(evaluation === null ? {} : { evaluation }),
        });
      } catch (erreur) {
        // La lecture ci-dessus ne protège pas d'une séance créée entre-temps :
        // seule l'unicité en base tranche.
        if (!(erreur instanceof JoinCodeAlreadyUsedError) || essai === ESSAIS_DE_CODE) throw erreur;
      }
    }
  }

  async open(input: { sessionId: string }): Promise<void> {
    await this.transition(input.sessionId, 'ouverte');
  }

  /**
   * ⛔ LE FIGEMENT (D10). La banque est copiée sur la séance, délais déjà
   * résolus, et plus rien ne relira la question vivante ensuite.
   *
   * ⛔ Et c'est TOUT OU RIEN : on résout les délais de toutes les questions
   * avant d'écrire la moindre ligne. Une séance à moitié figée est le pire état
   * possible devant une classe, et refuser ici, avant que l'écran s'allume,
   * est tout l'intérêt du refus.
   */
  async start(input: { sessionId: string }): Promise<void> {
    const session = await this.require(input.sessionId);
    if (!peutPasserA(session.status, 'en-cours')) {
      throw new InvalidSessionTransitionError(session.status, 'en-cours');
    }

    const deckId = session.deckId;
    if (deckId === null) throw new SessionBankDeletedError(session.id);
    const banque = await this.banks.findById(deckId);
    if (banque === null) throw new BankNotFoundError(deckId);
    if (banque.questions.length === 0) {
      throw new EmptyBankError(banque.id);
    }

    const figees: Omit<FrozenQuestion, 'id'>[] = [];
    for (const question of banque.questions) {
      const delai = resoudreLeDelai({
        mode: session.mode,
        questionTimeLimit: question.timeLimit,
        sessionDefault: session.defaultTimeLimit,
        ...(session.evaluation === null ? {} : { evaluationTiming: session.evaluation.timing }),
      });
      if (delai.kind === 'refuse') {
        throw new TimeLimitUnresolvableError(question.rank, delai.raison);
      }
      figees.push({
        rank: question.rank,
        questionId: question.id,
        prompt: question.prompt,
        imageId: question.imageId,
        imageAlt: question.imageAlt,
        answerMode: question.answerMode,
        timeLimitResolved: delai.seconds,
        regles: question.regles,
        options: question.options,
        acceptedAnswers: question.acceptedAnswers,
        openedAt: null,
        deadlineAt: null,
        closedAt: null,
      });
    }

    await this.sessions.demarrer(session.id, figees);

    if (this.eventBus !== undefined) {
      await emitQuiz(this.eventBus, 'quiz.session.started', {
        sessionId: session.id,
        deckId,
        mode: session.mode,
        questionCount: figees.length,
        participantCount: session.participants.length,
      });
    }
  }

  async rename(input: { sessionId: string; participantId: string; name: string | null }): Promise<void> {
    // ⛔ L'appartenance, comme `RenameTeamUseCase` du loto (#29) : le
    // cloisonnement Prisma borne au locataire, pas à la séance, et l'écriture
    // (`updateMany`) ne dit rien quand elle ne touche personne.
    const session = await this.require(input.sessionId);
    if (!session.participants.some((p) => p.id === input.participantId)) {
      throw new ParticipantNotFoundError(input.participantId);
    }

    // `null` est une valeur VOULUE et non une absence : c'est ainsi que
    // l'animatrice annule un renommage. Même décision que l'issue #29.
    const nettoye = input.name === null ? null : input.name.trim();
    await this.sessions.renameParticipant({
      participantId: input.participantId,
      name: nettoye === '' ? null : nettoye,
    });
  }

  async list(): Promise<readonly Session[]> {
    return this.sessions.list();
  }

  async findOne(input: { sessionId: string }): Promise<Session> {
    return this.require(input.sessionId);
  }

  async vueDeSalle(input: { sessionId: string }): Promise<VueDeSalle> {
    const session = await this.require(input.sessionId);
    const reponses = await this.sessions.allAnswers(session.id);
    return {
      session,
      scoresVisibles: scoresDesQuestionsFermees(session.questions, reponses),
      roster: await this.rosterSeats(session),
    };
  }

  private async rosterSeats(session: Session): Promise<readonly RosterSeatView[] | null> {
    if (session.rosterId === null) return null;
    const roster = await this.rosters.findById(session.rosterId);
    if (roster === null) return null;
    const held = new Set(session.seats.filter((seat) => seat.holderGuestId !== null).map((seat) => seat.studentId));
    return roster.students.map((student) => ({
      studentId: student.id,
      display: student.display,
      taken: held.has(student.id),
    }));
  }

  private async transition(sessionId: string, vers: SessionStatus): Promise<void> {
    const session = await this.require(sessionId);
    if (!peutPasserA(session.status, vers)) {
      throw new InvalidSessionTransitionError(session.status, vers);
    }
    await this.sessions.setStatus(sessionId, vers);
  }

  private async require(sessionId: string): Promise<Session> {
    const session = await this.sessions.findById(sessionId);
    if (session === null) throw new SessionNotFoundError(sessionId);
    return session;
  }
}
