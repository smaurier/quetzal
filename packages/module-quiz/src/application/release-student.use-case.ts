import { Injectable } from '@nestjs/common';
import { SessionWithoutRosterError, SessionNotFoundError } from '../domain/errors.js';
import type { SessionRepository } from '../domain/ports/session.repository.js';

@Injectable()
export class ReleaseStudentUseCase {
  constructor(private readonly sessions: SessionRepository) {}

  /**
   * Returns the released participant and its former holder, so the presentation cuts that device and
   * only that one: another device may already have taken the name back (spec L7).
   */
  async execute(input: { sessionId: string; studentId: string }): Promise<{ participantId: string; holderGuestId: string } | null> {
    const session = await this.sessions.findById(input.sessionId);
    if (session === null) throw new SessionNotFoundError(input.sessionId);
    if (session.rosterId === null) throw new SessionWithoutRosterError(session.id);

    const seat = session.seats.find((candidate) => candidate.studentId === input.studentId);
    if (seat === undefined || seat.holderGuestId === null) return null;

    const released = await this.sessions.releaseStudentSeat({
      participantId: seat.participantId,
      holderGuestId: seat.holderGuestId,
    });
    return released ? { participantId: seat.participantId, holderGuestId: seat.holderGuestId } : null;
  }
}
