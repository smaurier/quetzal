import { Injectable } from '@nestjs/common';
import { SessionWithoutRosterError, SessionNotFoundError } from '../domain/errors.js';
import type { SessionRepository } from '../domain/ports/session.repository.js';

@Injectable()
export class ReleaseStudentUseCase {
  constructor(private readonly sessions: SessionRepository) {}

  /**
   * Returns the released participant so the presentation can disconnect the device that held it:
   * an answer is not checked against membership again, and that device would keep answering (spec L7).
   */
  async execute(input: { sessionId: string; studentId: string }): Promise<{ participantId: string } | null> {
    const session = await this.sessions.findById(input.sessionId);
    if (session === null) throw new SessionNotFoundError(input.sessionId);
    if (session.rosterId === null) throw new SessionWithoutRosterError(session.id);

    const seat = session.seats.find((candidate) => candidate.studentId === input.studentId);
    if (seat === undefined || seat.holderGuestId === null) return null;

    const released = await this.sessions.releaseStudentSeat({
      participantId: seat.participantId,
      holderGuestId: seat.holderGuestId,
    });
    return released ? { participantId: seat.participantId } : null;
  }
}
