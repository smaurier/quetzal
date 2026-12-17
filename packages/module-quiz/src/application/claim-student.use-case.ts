import { Injectable } from '@nestjs/common';
import { decideClaim, type ClaimRefusal } from '../domain/claim.js';
import {
  GuestAlreadySeatedError,
  SessionWithoutRosterError,
  ParticipantIndexTakenError,
  ParticipantNotFoundError,
  SessionClosedToJoinError,
  SessionNotFoundError,
  StudentAlreadyHeldError,
  StudentNotInRosterError,
} from '../domain/errors.js';
import type { RosterRepository } from '../domain/ports/roster.repository.js';
import type { Session, SessionRepository } from '../domain/ports/session.repository.js';
import { ROSTER_MAX_STUDENTS } from '../domain/roster.js';
import { peutRejoindre } from '../domain/session-status.js';
import type { PlaceAttribuee } from './join-session.use-case.js';

/** Every concurrent claim can win an index or the name first: the #82 margin, over the roster ceiling. */
const MAX_ATTEMPTS = ROSTER_MAX_STUDENTS + 3;

const REFUSALS: Readonly<Record<ClaimRefusal, new (studentId: string) => Error>> = {
  'not-in-roster': StudentNotInRosterError,
  held: StudentAlreadyHeldError,
  'already-seated': GuestAlreadySeatedError,
};

type Attempt = { readonly kind: 'placed'; readonly place: PlaceAttribuee } | { readonly kind: 'lost-race'; readonly error: Error };

interface ClaimInput {
  sessionId: string;
  guestId: string;
  studentId: string;
}

@Injectable()
export class ClaimStudentUseCase {
  constructor(
    private readonly sessions: SessionRepository,
    private readonly rosters: RosterRepository) {}

  /** A lost race is read again, never retried blind: the winner may be this very device tapping twice. */
  async execute(input: ClaimInput): Promise<PlaceAttribuee> {
    for (let attempt = 1; ; attempt += 1) {
      const outcome = await this.attempt(input);
      if (outcome.kind === 'placed') return outcome.place;
      if (attempt >= MAX_ATTEMPTS) throw outcome.error;
    }
  }

  private async attempt(input: ClaimInput): Promise<Attempt> {
    const session = await this.sessions.findById(input.sessionId);
    if (session === null) throw new SessionNotFoundError(input.sessionId);
    if (session.rosterId === null) throw new SessionWithoutRosterError(session.id);

    const roster = await this.rosters.findById(session.rosterId);
    const student = roster?.students.find((candidate) => candidate.id === input.studentId) ?? null;
    const guestSeat = session.seats.find((seat) => seat.holderGuestId === input.guestId) ?? null;
    const studentSeat = session.seats.find((seat) => seat.studentId === input.studentId) ?? null;

    const decision = decideClaim({
      guestId: input.guestId,
      studentId: input.studentId,
      studentInRoster: student !== null,
      guestSeat,
      studentSeat,
    });

    if (decision.kind === 'refused') throw new REFUSALS[decision.reason](input.studentId);
    if (decision.kind === 'already-yours') return placed(session, decision.participantId, true);

    if (student === null) throw new StudentNotInRosterError(input.studentId);
    if (!peutRejoindre(session.status)) throw new SessionClosedToJoinError(session.status);

    if (decision.kind === 'take') {
      try {
        const taken = await this.sessions.takeStudentSeat({
          participantId: decision.participantId,
          guestId: input.guestId,
          displayName: student.display,
        });
        return taken
          ? placed(session, decision.participantId, true)
          : { kind: 'lost-race', error: new StudentAlreadyHeldError(input.studentId) };
      } catch (err) {
        if (err instanceof GuestAlreadySeatedError) return { kind: 'lost-race', error: err };
        throw err;
      }
    }

    const participantIndex = session.participants.reduce((highest, p) => Math.max(highest, p.participantIndex), 0) + 1;
    try {
      const participant = await this.sessions.seatStudent({
        sessionId: session.id,
        participantIndex,
        studentId: input.studentId,
        guestId: input.guestId,
        displayName: student.display,
      });
      return { kind: 'placed', place: { participantId: participant.id, participantIndex, retour: false } };
    } catch (err) {
      // GuestAlreadySeatedError too: the seat this device holds may be this very student, from a double tap.
      if (err instanceof ParticipantIndexTakenError || err instanceof StudentAlreadyHeldError || err instanceof GuestAlreadySeatedError) {
        return { kind: 'lost-race', error: err };
      }
      throw err;
    }
  }
}

function placed(session: Session, participantId: string, retour: boolean): Attempt {
  const participant = session.participants.find((p) => p.id === participantId);
  if (participant === undefined) throw new ParticipantNotFoundError(participantId);
  return { kind: 'placed', place: { participantId, participantIndex: participant.participantIndex, retour } };
}
