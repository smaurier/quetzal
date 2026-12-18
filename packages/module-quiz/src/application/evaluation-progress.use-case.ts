import { Injectable } from '@nestjs/common';
import { closureOf } from '../domain/attempt.js';
import type { AttemptRepository } from '../domain/ports/attempt.repository.js';
import type { SessionRepository } from '../domain/ports/session.repository.js';
import { snapshotOf } from './attempt-navigation.use-case.js';
import { requireEvaluation } from './evaluation-guards.js';
import type { Horloge } from './run-question.use-case.js';

/** The teacher's side of the copies. Step 2 needs only the count of « Terminer » (spec E6); 3a follows. */
@Injectable()
export class EvaluationProgressUseCase {
  constructor(
    private readonly sessions: SessionRepository,
    private readonly attempts: AttemptRepository,
    private readonly now: Horloge) {}

  async composing(input: { sessionId: string }): Promise<number> {
    const { session, settings } = await requireEvaluation(this.sessions, input.sessionId);
    const now = this.now();
    const copies = await this.attempts.listForSession(session.id);
    return copies.filter((attempt) => closureOf(snapshotOf(session, settings, attempt), now).kind === 'open').length;
  }
}
