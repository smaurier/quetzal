import type { AnswerMode } from '../answer-mode.js';
import type { EvaluationSettings } from '../evaluation-timings.js';
import type { SessionMode } from '../session-mode.js';
import type { SessionStatus } from '../session-status.js';
import type { ReglesDeSaisie } from '../normalisation.js';
import type { QuestionOption } from './question-bank.repository.js';

/** La question figée. `Omit<QuestionOption, 'id'>` serait faux : l'écran élève a besoin d'identifiants stables pour désigner son choix. */
export interface FrozenQuestion {
  id: string;
  rank: number;
  questionId: string;
  prompt: string;
  imageId: string | null;
  imageAlt: string | null;
  answerMode: AnswerMode;
  /** Le délai qui FAIT FOI (D10). `null` en mode contrôle. */
  timeLimitResolved: number | null;
  regles: ReglesDeSaisie;
  options: readonly QuestionOption[];
  acceptedAnswers: readonly string[];
  openedAt: Date | null;
  deadlineAt: Date | null;
  closedAt: Date | null;
}

export interface Participant {
  id: string;
  participantIndex: number;
  name: string | null;
  score: number;
  memberNames: readonly string[];
  /** Issue #124 : les questions fermées avant ne le concernent pas. */
  joinedAt: Date;
}

/**
 * A student seated in a session linked to a roster. `holderGuestId` is the device holding the name;
 * `null` means the teacher released it (spec L7).
 */
export interface StudentSeat {
  readonly participantId: string;
  readonly studentId: string;
  readonly holderGuestId: string | null;
}

export interface Session {
  id: string;
  /** `null` : la banque a ete supprimee, la seance reste lisible (tache 6b). */
  deckId: string | null;
  /** `null`: a session without a roster, where each student types a name. */
  rosterId: string | null;
  seats: readonly StudentSeat[];
  mode: SessionMode;
  status: SessionStatus;
  maxParticipants: number;
  joinCode: string;
  defaultTimeLimit: number | null;
  /** Spec of step 2, § 5: set exactly when the mode is `evaluation`. */
  evaluation: EvaluationSettings | null;
  guestLocale: string | null;
  /** E6: a copy closes when its session ends. */
  finishedAt: Date | null;
  questions: readonly FrozenQuestion[];
  participants: readonly Participant[];
}

export interface NewAnswer {
  sessionQuestionId: string;
  participantId: string;
  authorGuestId: string;
  optionId: string | null;
  value: string | null;
  isCorrect: boolean;
  elapsedMs: number;
  points: number;
}

export interface AnswerRow extends NewAnswer {
  id: string;
}

export interface SessionRepository {
  create(input: {
    deckId: string;
    mode: SessionMode;
    maxParticipants: number;
    defaultTimeLimit: number | null;
    guestLocale: string | null;
    joinCode: string;
    createdBy: string;
    rosterId?: string;
    evaluation?: EvaluationSettings;
  }): Promise<Session>;

  findById(sessionId: string): Promise<Session | null>;
  findByJoinCode(joinCode: string): Promise<Session | null>;
  list(): Promise<readonly Session[]>;

  setStatus(sessionId: string, status: SessionStatus): Promise<void>;

  /**
   * Fige les questions ET passe la séance `en-cours`, en une seule écriture :
   * une séance ouverte avec des questions figées ne pourrait plus démarrer
   * (l'unicité `(sessionId, rank)` refuserait le second figement). Un rang déjà
   * figé fait tout échouer ; une séance inconnue lève `SessionNotFoundError`.
   */
  demarrer(sessionId: string, questions: readonly Omit<FrozenQuestion, 'id'>[]): Promise<void>;

  openQuestion(input: {
    sessionQuestionId: string;
    openedAt: Date;
    deadlineAt: Date | null;
  }): Promise<void>;
  closeQuestion(input: { sessionQuestionId: string; closedAt: Date }): Promise<void>;

  /**
   * Le participant naît avec son premier membre, en une seule écriture : un
   * participant sans membre occuperait son index sans qu'aucune reconnexion
   * ne le retrouve.
   */
  ajouterParticipant(input: {
    sessionId: string;
    participantIndex: number;
    guestId: string;
    displayName: string;
  }): Promise<Participant>;
  /**
   * Issue #83 : au-delà du plafond, l'arrivant rejoint un participant existant.
   * Un même invité deux fois dans le même participant est refusé par la base.
   */
  ajouterMembre(input: { participantId: string; guestId: string; displayName: string }): Promise<Participant>;
  findParticipantByGuest(input: {
    sessionId: string;
    guestId: string;
  }): Promise<Participant | null>;
  renameParticipant(input: { participantId: string; name: string | null }): Promise<void>;

  /**
   * Creates the student's participant with its holder and first member, in one write. Throws
   * `ParticipantIndexTakenError` or `StudentAlreadyHeldError` when a concurrent claim got there first,
   * and `GuestAlreadySeatedError` when the device already holds a name in the session.
   */
  seatStudent(input: {
    sessionId: string;
    participantIndex: number;
    studentId: string;
    guestId: string;
    displayName: string;
  }): Promise<Participant>;
  /**
   * Conditional write: `false` when another device took the released name first. Throws
   * `GuestAlreadySeatedError` when the device already holds a name in the session.
   */
  takeStudentSeat(input: { participantId: string; guestId: string; displayName: string }): Promise<boolean>;
  /**
   * Conditional on the holder that was read: `false` when the name changed hands since, so a stale
   * release never evicts the device that took it back. The participant and its answers stay.
   */
  releaseStudentSeat(input: { participantId: string; holderGuestId: string }): Promise<boolean>;

  /** Spec of step 2, E9: the key's hash, on the seat of that holder only. A release clears it. */
  setSeatKeyHash(input: { participantId: string; holderGuestId: string; seatKeyHash: string }): Promise<boolean>;
  findSeatByKeyHash(input: { sessionId: string; seatKeyHash: string }): Promise<StudentSeat | null>;
  /**
   * E9: passes the seat to a new device on the condition that its key is still that one (one winner),
   * renews the key and swaps the former holder's member for the new device's. `null` when the key
   * changed first. Throws `GuestAlreadySeatedError` when the new device already holds another name.
   */
  resumeSeat(input: {
    participantId: string;
    seatKeyHash: string;
    guestId: string;
    newSeatKeyHash: string;
    displayName: string;
  }): Promise<{ formerHolderGuestId: string | null } | null>;

  /**
   * Écrit la réponse ET ajoute `answer.points` au score, en une seule écriture.
   * Rend `null` quand le participant a déjà répondu (l'unicité vit en base),
   * score inchangé : un rejeu ne doit jamais compter deux fois, ni une
   * réponse écrite rester sans ses points.
   *
   * `seatHolder` : dans une séance liée, l'invité qui doit tenir le nom au moment même de
   * l'écriture, sinon `SeatNotHeldError` sans rien écrire (spec de l'étape 2, E10). `null` hors
   * séance liée.
   */
  enregistrerReponse(answer: NewAnswer, condition: { seatHolder: string | null }): Promise<AnswerRow | null>;
  /**
   * Spec of step 2, E7: in an evaluation, the answer is rewritten while its question is open for the
   * student. One row per question and participant still; the score moves by the difference of
   * points. Same holder condition as `enregistrerReponse`, in the same write.
   */
  rewriteAnswer(answer: NewAnswer, condition: { seatHolder: string | null }): Promise<AnswerRow>;
  answersFor(sessionQuestionId: string): Promise<readonly AnswerRow[]>;
  allAnswers(sessionId: string): Promise<readonly AnswerRow[]>;
}
