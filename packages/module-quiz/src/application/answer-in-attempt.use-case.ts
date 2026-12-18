import { Injectable } from '@nestjs/common';
import { estJuste } from '../domain/answer-check.js';
import { answerWindow } from '../domain/attempt.js';
import { AnswerTooLateError, AttemptNotFoundError, NoQuestionOpenError, QuestionNotFoundError } from '../domain/errors.js';
import type { AttemptRepository } from '../domain/ports/attempt.repository.js';
import type { SessionRepository } from '../domain/ports/session.repository.js';
import { pointsPour } from '../domain/scoring.js';
import { ecritureDe, jouable } from './answer-question.use-case.js';
import { snapshotOf } from './attempt-navigation.use-case.js';
import { requireEvaluation, requireHeldSeat } from './evaluation-guards.js';
import type { Horloge } from './run-question.use-case.js';

/** What the student hears back: that the answer is saved, never whether it is right (spec of step 2, E8). */
export interface SavedAnswer {
  readonly sessionQuestionId: string;
  readonly dansLaGrace: boolean;
}

/**
 * Spec of step 2, E7: an evaluation answer is saved as it goes, and rewritten while its question is
 * open for the student. No `quiz.answer.recorded`: nothing listens to it, and an answer rewritten at
 * each change would flood it.
 */
@Injectable()
export class AnswerInAttemptUseCase {
  constructor(
    private readonly sessions: SessionRepository,
    private readonly attempts: AttemptRepository,
    private readonly now: Horloge) {}

  async execute(input: {
    sessionId: string;
    participantId: string;
    guestId: string;
    sessionQuestionId: string;
    optionId?: string;
    value?: string;
  }): Promise<SavedAnswer> {
    const { session, settings } = await requireEvaluation(this.sessions, input.sessionId);
    requireHeldSeat(session, input.participantId, input.guestId);
    const attempt = await this.attempts.findByParticipant(input.participantId);
    if (attempt === null) throw new AttemptNotFoundError(input.participantId);
    const written = ecritureDe(input);

    const now = this.now();
    const window = answerWindow(snapshotOf(session, settings, attempt), input.sessionQuestionId, now);
    if (window.kind === 'not-seen') throw new NoQuestionOpenError(session.id);
    if (window.kind === 'trop-tard') throw new AnswerTooLateError(window.raison);

    const question = session.questions.find((candidate) => candidate.id === input.sessionQuestionId);
    const seen = attempt.seen.find((candidate) => candidate.sessionQuestionId === input.sessionQuestionId);
    if (question === undefined || seen === undefined) throw new QuestionNotFoundError(input.sessionQuestionId);

    const isCorrect = estJuste(jouable(question), {
      ...(input.optionId === undefined ? {} : { optionId: input.optionId }),
      ...(input.value === undefined ? {} : { texte: input.value }),
    });
    await this.sessions.rewriteAnswer({
      sessionQuestionId: question.id,
      participantId: input.participantId,
      authorGuestId: input.guestId,
      optionId: written.optionId,
      value: written.value,
      isCorrect,
      elapsedMs: now - seen.openedAt.getTime(),
      points: pointsPour({ mode: session.mode, openedAt: seen.openedAt.getTime(), deadlineAt: null }, { isCorrect, arriveeMs: now }),
    }, { seatHolder: input.guestId });
    return { sessionQuestionId: question.id, dansLaGrace: window.kind === 'dans-la-grace' };
  }
}
