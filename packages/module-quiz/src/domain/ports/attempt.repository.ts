import type { ExtraTime } from '../extra-time-kinds.js';

/** A question as the student saw it (spec of step 2, § 5). */
export interface AttemptQuestion {
  readonly sessionQuestionId: string;
  readonly openedAt: Date;
  readonly deadlineAt: Date | null;
  readonly closedAt: Date | null;
  readonly flagged: boolean;
}

/** A student's copy in an evaluation. */
export interface Attempt {
  readonly id: string;
  readonly participantId: string;
  readonly startedAt: Date;
  /** Global timing only, accommodation included. */
  readonly deadlineAt: Date | null;
  /** Copied from the student at the start (E4). */
  readonly extraTime: ExtraTime;
  readonly submittedAt: Date | null;
  /** In the order the student opened them. */
  readonly seen: readonly AttemptQuestion[];
}

export interface AttemptRepository {
  /** One copy per participant, held by the database: a second start returns the first, untouched. */
  start(input: { participantId: string; startedAt: Date; deadlineAt: Date | null; extraTime: ExtraTime }): Promise<Attempt>;
  findByParticipant(participantId: string): Promise<Attempt | null>;
  listForSession(sessionId: string): Promise<readonly Attempt[]>;
  /** One line per question: opening it again keeps its first opening and its deadline. */
  openQuestion(input: { attemptId: string; sessionQuestionId: string; openedAt: Date; deadlineAt: Date | null }): Promise<void>;
  /** Keeps the first closing. */
  closeQuestion(input: { attemptId: string; sessionQuestionId: string; closedAt: Date }): Promise<void>;
  setFlag(input: { attemptId: string; sessionQuestionId: string; flagged: boolean }): Promise<void>;
  /** Conditional: `false` when the copy was already handed in, and the first instant stays. */
  submit(input: { attemptId: string; submittedAt: Date }): Promise<boolean>;
}
