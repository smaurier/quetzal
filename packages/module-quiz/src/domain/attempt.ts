import { accueilDeLaReponse, type AccueilDeReponse } from './deadline.js';
import type { EvaluationSettings } from './evaluation-timings.js';

/** A frozen question of the session, as the copy orders it. */
export interface QuestionSlot {
  readonly sessionQuestionId: string;
  readonly rank: number;
  /** Seconds, set only when the evaluation is timed per question. */
  readonly timeLimitSeconds: number | null;
}

/** A question as this student saw it. Instants in milliseconds. */
export interface SeenQuestion {
  readonly sessionQuestionId: string;
  /** Its first opening for this student. */
  readonly openedAt: number;
  /** Timed per question only, accommodation included. */
  readonly deadlineAt: number | null;
  /** A linear copy closes a question when the student moves on. */
  readonly closedAt: number | null;
  readonly flagged: boolean;
}

/** A student's copy at a given instant (spec of step 2, E4 to E7). Instants in milliseconds. */
export interface AttemptSnapshot {
  readonly settings: EvaluationSettings;
  /** In the teacher's order. */
  readonly questions: readonly QuestionSlot[];
  readonly startedAt: number;
  /** Global timing only, accommodation included. */
  readonly deadlineAt: number | null;
  readonly submittedAt: number | null;
  readonly sessionFinishedAt: number | null;
  readonly seen: readonly SeenQuestion[];
}

export type AttemptClosure =
  | { readonly kind: 'open' }
  | { readonly kind: 'closed'; readonly reason: 'submitted' | 'expired' | 'finished' };

export type AnswerWindow = AccueilDeReponse | { readonly kind: 'not-seen' };

function seenOf(attempt: AttemptSnapshot, sessionQuestionId: string): SeenQuestion | undefined {
  return attempt.seen.find((question) => question.sessionQuestionId === sessionQuestionId);
}

function earliest(...instants: readonly (number | null)[]): number | null {
  const set = instants.filter((instant): instant is number => instant !== null);
  return set.length === 0 ? null : Math.min(...set);
}

/**
 * E6. Timed per question, a question opens only when the screen asks for it (E4): the copy runs out
 * with its last question, once seen, and not before.
 */
export function closureOf(attempt: AttemptSnapshot, now: number): AttemptClosure {
  if (attempt.submittedAt !== null) return { kind: 'closed', reason: 'submitted' };
  if (attempt.sessionFinishedAt !== null) return { kind: 'closed', reason: 'finished' };
  if (attempt.deadlineAt !== null && now > attempt.deadlineAt) return { kind: 'closed', reason: 'expired' };
  const last = attempt.questions.at(-1);
  const lastSeen = last === undefined ? undefined : seenOf(attempt, last.sessionQuestionId);
  if (lastSeen !== undefined && lastSeen.deadlineAt !== null && now > lastSeen.deadlineAt) {
    return { kind: 'closed', reason: 'expired' };
  }
  return { kind: 'open' };
}

/** The question a linear copy shows right now: not moved on from, and within its own deadline. */
export function openQuestionOf(attempt: AttemptSnapshot, now: number): SeenQuestion | null {
  if (closureOf(attempt, now).kind === 'closed') return null;
  return attempt.seen.find((question) =>
    question.closedAt === null && (question.deadlineAt === null || now <= question.deadlineAt)) ?? null;
}

/** In a linear copy, the next question in the teacher's order, once the current one is closed. */
export function nextQuestionToOpen(attempt: AttemptSnapshot, now: number): QuestionSlot | null {
  if (closureOf(attempt, now).kind === 'closed' || openQuestionOf(attempt, now) !== null) return null;
  return attempt.questions.find((slot) => seenOf(attempt, slot.sessionQuestionId) === undefined) ?? null;
}

/**
 * E7: whether an answer to this question is still received. The window ends at the earlier of the
 * question's deadline and the copy's, or when the question, the copy or the session was closed;
 * the grace of the quiz spec (§ 8, point 1) follows either end.
 */
export function answerWindow(attempt: AttemptSnapshot, sessionQuestionId: string, now: number): AnswerWindow {
  const question = seenOf(attempt, sessionQuestionId);
  if (question === undefined) return { kind: 'not-seen' };
  return accueilDeLaReponse({
    deadlineAt: earliest(question.deadlineAt, attempt.deadlineAt),
    closedAt: earliest(question.closedAt, attempt.submittedAt, attempt.sessionFinishedAt),
  }, now);
}

/** E4: the duration that counts for the student right now, `null` when no clock runs. */
export function remainingMs(attempt: AttemptSnapshot, now: number): number | null {
  const end = earliest(attempt.deadlineAt, openQuestionOf(attempt, now)?.deadlineAt ?? null);
  return end === null ? null : Math.max(0, end - now);
}
