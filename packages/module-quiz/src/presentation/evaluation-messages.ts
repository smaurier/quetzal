import { Inject, Injectable } from '@nestjs/common';
import { AnswerInAttemptUseCase, type SavedAnswer } from '../application/answer-in-attempt.use-case.js';
import { AttemptNavigationUseCase, type AttemptView } from '../application/attempt-navigation.use-case.js';
import { SeatKeyUseCase, type ResumedSeat } from '../application/seat-key.use-case.js';
import { StartAttemptUseCase } from '../application/start-attempt.use-case.js';
import { questionPourLaSalle } from './quiz.broadcaster.js';

/** Who makes a gesture of the copy: read from the socket, never from the message. */
export interface CopyHolder {
  sessionId: string;
  participantId: string;
  guestId: string;
}

/**
 * ⛔ What a student's screen receives of its copy (spec of step 2, E8): a whitelist, like the room's.
 * The question goes out as the room sees it, without what is right; the answer is the student's own.
 */
export function copiePourEleve(view: AttemptView) {
  return {
    timing: view.timing,
    allowGoBack: view.allowGoBack,
    closure: view.closure.kind === 'open' ? { kind: 'open' as const } : { kind: 'closed' as const, reason: view.closure.reason },
    remainingMs: view.remainingMs,
    questions: view.questions.map(({ sessionQuestionId, rank, seen, answered, flagged, current }) => ({
      sessionQuestionId, rank, seen, answered, flagged, current,
    })),
    current: view.current === null
      ? null
      : {
        question: questionPourLaSalle(view.current.question),
        answer: view.current.answer === null ? null : { optionId: view.current.answer.optionId, value: view.current.answer.value },
      },
  };
}

/** The gestures of a copy, for the gateway: one dependency instead of four. */
@Injectable()
export class EvaluationMessages {
  constructor(
    @Inject(StartAttemptUseCase) private readonly start: StartAttemptUseCase,
    @Inject(AttemptNavigationUseCase) private readonly navigation: AttemptNavigationUseCase,
    @Inject(AnswerInAttemptUseCase) private readonly answers: AnswerInAttemptUseCase,
    @Inject(SeatKeyUseCase) private readonly seatKeys: SeatKeyUseCase) {}

  /** « Commencer » opens the copy at its first question, so that one tap shows something to answer. */
  async begin(holder: CopyHolder): Promise<AttemptView> {
    await this.start.execute(holder);
    const view = await this.navigation.view(holder);
    const first = view.questions[0];
    if (view.closure.kind === 'closed' || first === undefined || view.questions.some((question) => question.seen)) return view;
    return view.allowGoBack
      ? this.navigation.show({ ...holder, sessionQuestionId: first.sessionQuestionId })
      : this.navigation.next({ ...holder, fromQuestionId: null });
  }

  view(holder: CopyHolder): Promise<AttemptView> {
    return this.navigation.view(holder);
  }

  /** The question the screen leaves: a double tap names one already left and does nothing. */
  next(holder: CopyHolder, fromQuestionId: string | null): Promise<AttemptView> {
    return this.navigation.next({ ...holder, fromQuestionId });
  }

  /** On a reconnection, a linear copy moves past a question that ran out while the student was away. */
  catchUp(holder: CopyHolder): Promise<AttemptView> {
    return this.navigation.catchUp(holder);
  }

  show(holder: CopyHolder, sessionQuestionId: string): Promise<AttemptView> {
    return this.navigation.show({ ...holder, sessionQuestionId });
  }

  flag(holder: CopyHolder, sessionQuestionId: string, flagged: boolean): Promise<AttemptView> {
    return this.navigation.flag({ ...holder, sessionQuestionId, flagged });
  }

  submit(holder: CopyHolder): Promise<AttemptView> {
    return this.navigation.submit(holder);
  }

  answer(holder: CopyHolder, answer: { sessionQuestionId: string; optionId?: string; value?: string }): Promise<SavedAnswer> {
    return this.answers.execute({ ...holder, ...answer });
  }

  issueSeatKey(input: { participantId: string; guestId: string }): Promise<string | null> {
    return this.seatKeys.issue(input);
  }

  resume(input: { sessionId: string; guestId: string; seatKey: string }): Promise<ResumedSeat> {
    return this.seatKeys.resume(input);
  }
}
