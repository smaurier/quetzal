import {
  EvaluationNotRunningError,
  NotAnEvaluationError,
  SeatNotHeldError,
  SessionNotFoundError,
} from '../domain/errors.js';
import type { EvaluationSettings } from '../domain/evaluation-timings.js';
import type { Session, SessionRepository, StudentSeat } from '../domain/ports/session.repository.js';

export interface RunningEvaluation {
  readonly session: Session;
  readonly settings: EvaluationSettings;
}

/** An evaluation, whatever its status: the gestures of a closed copy are refused by its closure, not here. */
export async function requireEvaluation(sessions: SessionRepository, sessionId: string): Promise<RunningEvaluation> {
  const session = await sessions.findById(sessionId);
  if (session === null) throw new SessionNotFoundError(sessionId);
  if (session.evaluation === null) throw new NotAnEvaluationError(sessionId);
  return { session, settings: session.evaluation };
}

/** E4: nothing starts before the teacher launched, nor once she ended. */
export function requireRunning(session: Session): void {
  if (session.status !== 'en-cours') throw new EvaluationNotRunningError(session.status);
}

/** The device must hold the student's name (spec L7): every gesture of a copy reads it again. */
export function requireHeldSeat(session: Session, participantId: string, guestId: string): StudentSeat {
  const seat = session.seats.find((candidate) => candidate.participantId === participantId);
  if (seat === undefined || seat.holderGuestId !== guestId) throw new SeatNotHeldError(participantId);
  return seat;
}
