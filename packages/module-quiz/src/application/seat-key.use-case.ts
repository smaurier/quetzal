import { Injectable } from '@nestjs/common';
import {
  SeatKeyRejectedError,
  SessionClosedToJoinError,
  SessionNotFoundError,
  SessionWithoutRosterError,
  StudentNotFoundError,
} from '../domain/errors.js';
import type { RosterRepository } from '../domain/ports/roster.repository.js';
import type { SeatKeys } from '../domain/ports/seat-keys.js';
import type { SessionRepository } from '../domain/ports/session.repository.js';
import { peutRejoindre } from '../domain/session-status.js';

export interface ResumedSeat {
  readonly participantId: string;
  /** The renewed key, for this device only. */
  readonly seatKey: string;
  /** The device the name leaves, to be told and cut; `null` when the name had been released. */
  readonly formerHolderGuestId: string | null;
}

/** Spec of step 2, E9: the key a device keeps to take its name back after a reload or an expired token. */
@Injectable()
export class SeatKeyUseCase {
  constructor(
    private readonly sessions: SessionRepository,
    private readonly rosters: RosterRepository,
    private readonly keys: SeatKeys) {}

  /** For the device that holds the name only: `null` when the name changed hands since. */
  async issue(input: { participantId: string; guestId: string }): Promise<string | null> {
    const issued = this.keys.issue();
    const kept = await this.sessions.setSeatKeyHash({
      participantId: input.participantId, holderGuestId: input.guestId, seatKeyHash: issued.hash,
    });
    return kept ? issued.key : null;
  }

  async resume(input: { sessionId: string; guestId: string; seatKey: string }): Promise<ResumedSeat> {
    const session = await this.sessions.findById(input.sessionId);
    if (session === null) throw new SessionNotFoundError(input.sessionId);
    if (session.rosterId === null) throw new SessionWithoutRosterError(session.id);
    if (!peutRejoindre(session.status)) throw new SessionClosedToJoinError(session.status);

    const seatKeyHash = this.keys.hashOf(input.seatKey);
    const seat = await this.sessions.findSeatByKeyHash({ sessionId: session.id, seatKeyHash });
    if (seat === null) throw new SeatKeyRejectedError(session.id);
    const roster = await this.rosters.findById(session.rosterId);
    const student = roster?.students.find((candidate) => candidate.id === seat.studentId);
    if (student === undefined) throw new StudentNotFoundError(seat.studentId);

    const renewed = this.keys.issue();
    const resumed = await this.sessions.resumeSeat({
      participantId: seat.participantId,
      seatKeyHash,
      guestId: input.guestId,
      newSeatKeyHash: renewed.hash,
      displayName: student.display,
    });
    if (resumed === null) throw new SeatKeyRejectedError(session.id);
    return { participantId: seat.participantId, seatKey: renewed.key, formerHolderGuestId: resumed.formerHolderGuestId };
  }
}
