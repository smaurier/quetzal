import { Injectable } from '@nestjs/common';
import { deadlineFrom } from '../domain/attempt-clock.js';
import { StudentNotFoundError } from '../domain/errors.js';
import type { Attempt, AttemptRepository } from '../domain/ports/attempt.repository.js';
import type { RosterRepository } from '../domain/ports/roster.repository.js';
import type { SessionRepository } from '../domain/ports/session.repository.js';
import { requireEvaluation, requireHeldSeat, requireRunning } from './evaluation-guards.js';
import type { Horloge } from './run-question.use-case.js';

/** « Commencer » (spec of step 2, E4): the student's clock starts here, frozen with the accommodation. */
@Injectable()
export class StartAttemptUseCase {
  constructor(
    private readonly sessions: SessionRepository,
    private readonly rosters: RosterRepository,
    private readonly attempts: AttemptRepository,
    private readonly now: Horloge) {}

  async execute(input: { sessionId: string; participantId: string; guestId: string }): Promise<Attempt> {
    const { session, settings } = await requireEvaluation(this.sessions, input.sessionId);
    requireRunning(session);
    const seat = requireHeldSeat(session, input.participantId, input.guestId);

    const already = await this.attempts.findByParticipant(input.participantId);
    if (already !== null) return already;

    const roster = session.rosterId === null ? null : await this.rosters.findById(session.rosterId);
    const student = roster?.students.find((candidate) => candidate.id === seat.studentId);
    if (student === undefined) throw new StudentNotFoundError(seat.studentId);

    const startedAt = this.now();
    const deadlineAt = settings.timing === 'global' && settings.globalTimeLimit !== null
      ? new Date(deadlineFrom(startedAt, settings.globalTimeLimit, student.extraTime))
      : null;
    return this.attempts.start({
      participantId: input.participantId,
      startedAt: new Date(startedAt),
      deadlineAt,
      extraTime: student.extraTime,
    });
  }
}
