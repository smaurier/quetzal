export interface ClaimInput {
  readonly guestId: string;
  readonly studentId: string;
  readonly studentInRoster: boolean;
  /** The seat whose holder is this guest: the only way a guest holds a name. */
  readonly guestSeat: { readonly participantId: string; readonly studentId: string } | null;
  /** The claimed student's seat in the session; a `null` holder means the teacher released it. */
  readonly studentSeat: { readonly participantId: string; readonly holderGuestId: string | null } | null;
}

export type ClaimRefusal = 'not-in-roster' | 'held' | 'already-seated';

export type ClaimDecision =
  | { readonly kind: 'create' }
  | { readonly kind: 'take'; readonly participantId: string }
  | { readonly kind: 'already-yours'; readonly participantId: string }
  | { readonly kind: 'refused'; readonly reason: ClaimRefusal };

export function decideClaim(input: ClaimInput): ClaimDecision {
  if (input.guestSeat !== null) {
    return input.guestSeat.studentId === input.studentId
      ? { kind: 'already-yours', participantId: input.guestSeat.participantId }
      : { kind: 'refused', reason: 'already-seated' };
  }
  if (!input.studentInRoster) return { kind: 'refused', reason: 'not-in-roster' };
  if (input.studentSeat === null) return { kind: 'create' };
  if (input.studentSeat.holderGuestId === null) return { kind: 'take', participantId: input.studentSeat.participantId };
  return { kind: 'refused', reason: 'held' };
}
