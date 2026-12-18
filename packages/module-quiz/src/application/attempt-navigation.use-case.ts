import { Injectable } from '@nestjs/common';
import {
  closureOf,
  nextQuestionToOpen,
  openQuestionOf,
  remainingMs,
  type AttemptClosure,
  type AttemptSnapshot,
  type QuestionSlot,
  type SeenQuestion,
} from '../domain/attempt.js';
import { deadlineFrom } from '../domain/attempt-clock.js';
import {
  AttemptClosedError,
  AttemptNotFoundError,
  GestureNotAllowedError,
  QuestionNotFoundError,
} from '../domain/errors.js';
import type { EvaluationSettings, EvaluationTiming } from '../domain/evaluation-timings.js';
import type { Attempt, AttemptRepository } from '../domain/ports/attempt.repository.js';
import type { AnswerRow, FrozenQuestion, Session, SessionRepository } from '../domain/ports/session.repository.js';
import { requireEvaluation, requireHeldSeat } from './evaluation-guards.js';
import type { Horloge } from './run-question.use-case.js';

/** One question in the frise (spec of step 2, E5). */
export interface FriseEntry {
  readonly sessionQuestionId: string;
  readonly rank: number;
  readonly seen: boolean;
  readonly answered: boolean;
  readonly flagged: boolean;
  readonly current: boolean;
}

/**
 * What the student's screen shows of the copy. The current question goes out whole here: the
 * presentation strips what the student must never receive (E8), as it does for the room.
 */
export interface AttemptView {
  readonly timing: EvaluationTiming;
  readonly allowGoBack: boolean;
  readonly closure: AttemptClosure;
  /** The duration that counts, never an instant (E4). */
  readonly remainingMs: number | null;
  readonly questions: readonly FriseEntry[];
  readonly current: {
    readonly question: FrozenQuestion;
    /** The student's own saved answer, to find it again after a reload; never whether it is right. */
    readonly answer: { readonly optionId: string | null; readonly value: string | null } | null;
  } | null;
}

interface Gesture {
  sessionId: string;
  participantId: string;
  guestId: string;
}

interface Loaded {
  readonly session: Session;
  readonly settings: EvaluationSettings;
  readonly attempt: Attempt;
  readonly snapshot: AttemptSnapshot;
}

/** The copy as the pure domain reads it: instants in milliseconds, slots in the teacher's order. */
export function snapshotOf(session: Session, settings: EvaluationSettings, attempt: Attempt): AttemptSnapshot {
  return {
    settings,
    questions: [...session.questions]
      .sort((a, b) => a.rank - b.rank)
      .map((question) => ({ sessionQuestionId: question.id, rank: question.rank, timeLimitSeconds: question.timeLimitResolved })),
    startedAt: attempt.startedAt.getTime(),
    deadlineAt: attempt.deadlineAt?.getTime() ?? null,
    submittedAt: attempt.submittedAt?.getTime() ?? null,
    sessionFinishedAt: session.finishedAt?.getTime() ?? null,
    seen: attempt.seen.map((question) => ({
      sessionQuestionId: question.sessionQuestionId,
      openedAt: question.openedAt.getTime(),
      deadlineAt: question.deadlineAt?.getTime() ?? null,
      closedAt: question.closedAt?.getTime() ?? null,
      flagged: question.flagged,
    })),
  };
}

/** The gestures of a copy (spec of step 2, E4 to E6), each answered with the view of the copy. */
@Injectable()
export class AttemptNavigationUseCase {
  constructor(
    private readonly sessions: SessionRepository,
    private readonly attempts: AttemptRepository,
    private readonly now: Horloge) {}

  async view(input: Gesture): Promise<AttemptView> {
    return this.render(await this.load(input), null);
  }

  /**
   * Linear copy: closes the question the screen leaves and opens the next one in the teacher's order.
   * ⛔ The screen names the question it leaves: a double tap, or a message replayed on reconnection,
   * names one already left and does nothing. Closing whatever is open skipped a question for good.
   */
  async next(input: Gesture & { fromQuestionId: string | null }): Promise<AttemptView> {
    const loaded = await this.load(input);
    if (loaded.settings.allowGoBack) throw new GestureNotAllowedError('next');
    const now = this.requireOpen(loaded);
    const current = openQuestionOf(loaded.snapshot, now);
    const leaving = current?.sessionQuestionId ?? lastOpened(loaded.snapshot)?.sessionQuestionId ?? null;
    if (input.fromQuestionId !== leaving) return this.render(loaded, null);
    if (current !== null) {
      await this.attempts.closeQuestion({
        attemptId: loaded.attempt.id, sessionQuestionId: current.sessionQuestionId, closedAt: new Date(now),
      });
    }
    const moved = await this.load(input);
    const slot = nextQuestionToOpen(moved.snapshot, now);
    if (slot !== null) await this.open(moved, slot, now);
    return this.render(await this.load(input), null);
  }

  /**
   * On a reconnection: a linear copy whose question ran out, or was left, while the student was away
   * moves on to the next one. Without it the screen had no question, no clock and no button.
   */
  async catchUp(input: Gesture): Promise<AttemptView> {
    const loaded = await this.load(input);
    const now = this.now();
    const last = lastOpened(loaded.snapshot);
    if (loaded.settings.allowGoBack || last === null || closureOf(loaded.snapshot, now).kind === 'closed'
      || openQuestionOf(loaded.snapshot, now) !== null) {
      return this.render(loaded, null);
    }
    return this.next({ ...input, fromQuestionId: last.sessionQuestionId });
  }

  /** Going back only: shows a question, opening it the first time. */
  async show(input: Gesture & { sessionQuestionId: string }): Promise<AttemptView> {
    const loaded = await this.load(input);
    if (!loaded.settings.allowGoBack) throw new GestureNotAllowedError('show-question');
    const now = this.requireOpen(loaded);
    const slot = loaded.snapshot.questions.find((candidate) => candidate.sessionQuestionId === input.sessionQuestionId);
    if (slot === undefined) throw new QuestionNotFoundError(input.sessionQuestionId);
    await this.open(loaded, slot, now);
    return this.render(await this.load(input), input.sessionQuestionId);
  }

  /** Going back only: « à revoir », on a question already shown. */
  async flag(input: Gesture & { sessionQuestionId: string; flagged: boolean }): Promise<AttemptView> {
    const loaded = await this.load(input);
    if (!loaded.settings.allowGoBack) throw new GestureNotAllowedError('flag');
    this.requireOpen(loaded);
    if (!loaded.attempt.seen.some((question) => question.sessionQuestionId === input.sessionQuestionId)) {
      throw new QuestionNotFoundError(input.sessionQuestionId);
    }
    await this.attempts.setFlag({ attemptId: loaded.attempt.id, sessionQuestionId: input.sessionQuestionId, flagged: input.flagged });
    return this.render(await this.load(input), input.sessionQuestionId);
  }

  /** « Rendre ma copie ». A copy already closed is returned as it is: handing in twice is no fault. */
  async submit(input: Gesture): Promise<AttemptView> {
    const loaded = await this.load(input);
    const now = this.now();
    if (closureOf(loaded.snapshot, now).kind === 'open') {
      await this.attempts.submit({ attemptId: loaded.attempt.id, submittedAt: new Date(now) });
    }
    return this.render(await this.load(input), null);
  }

  private async load(input: Gesture): Promise<Loaded> {
    const { session, settings } = await requireEvaluation(this.sessions, input.sessionId);
    requireHeldSeat(session, input.participantId, input.guestId);
    const attempt = await this.attempts.findByParticipant(input.participantId);
    if (attempt === null) throw new AttemptNotFoundError(input.participantId);
    return { session, settings, attempt, snapshot: snapshotOf(session, settings, attempt) };
  }

  private requireOpen(loaded: Loaded): number {
    const now = this.now();
    const closure = closureOf(loaded.snapshot, now);
    if (closure.kind === 'closed') throw new AttemptClosedError(closure.reason);
    return now;
  }

  private async open(loaded: Loaded, slot: QuestionSlot, now: number): Promise<void> {
    const deadline = loaded.settings.timing === 'per_question' && slot.timeLimitSeconds !== null
      ? new Date(deadlineFrom(now, slot.timeLimitSeconds, loaded.attempt.extraTime))
      : null;
    await this.attempts.openQuestion({
      attemptId: loaded.attempt.id, sessionQuestionId: slot.sessionQuestionId, openedAt: new Date(now), deadlineAt: deadline,
    });
  }

  /**
   * Linear: the current question is the one open now. Going back: the one the gesture names, or, on a
   * reload, the last one opened.
   */
  private async render(loaded: Loaded, focus: string | null): Promise<AttemptView> {
    const now = this.now();
    const closure = closureOf(loaded.snapshot, now);
    const answers = (await this.sessions.allAnswers(loaded.session.id))
      .filter((answer) => answer.participantId === loaded.attempt.participantId);
    const currentId = closure.kind === 'closed' ? null : this.currentOf(loaded, focus, now);
    const question = currentId === null ? undefined : loaded.session.questions.find((candidate) => candidate.id === currentId);
    return {
      timing: loaded.settings.timing,
      allowGoBack: loaded.settings.allowGoBack,
      closure,
      remainingMs: remainingMs(loaded.snapshot, now),
      questions: loaded.snapshot.questions.map((slot) => {
        const seen = loaded.attempt.seen.find((candidate) => candidate.sessionQuestionId === slot.sessionQuestionId);
        return {
          sessionQuestionId: slot.sessionQuestionId,
          rank: slot.rank,
          seen: seen !== undefined,
          answered: answers.some((answer) => answer.sessionQuestionId === slot.sessionQuestionId),
          flagged: seen?.flagged ?? false,
          current: slot.sessionQuestionId === currentId,
        };
      }),
      current: question === undefined ? null : { question, answer: ownAnswer(answers, question.id) },
    };
  }

  private currentOf(loaded: Loaded, focus: string | null, now: number): string | null {
    if (!loaded.settings.allowGoBack) return openQuestionOf(loaded.snapshot, now)?.sessionQuestionId ?? null;
    if (focus !== null) return focus;
    return lastOpened(loaded.snapshot)?.sessionQuestionId ?? null;
  }
}

function lastOpened(snapshot: AttemptSnapshot): SeenQuestion | null {
  return [...snapshot.seen].sort((a, b) => b.openedAt - a.openedAt)[0] ?? null;
}

function ownAnswer(answers: readonly AnswerRow[], sessionQuestionId: string): { optionId: string | null; value: string | null } | null {
  const answer = answers.find((candidate) => candidate.sessionQuestionId === sessionQuestionId);
  return answer === undefined ? null : { optionId: answer.optionId, value: answer.value };
}
