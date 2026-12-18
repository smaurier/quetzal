import { describe, expect, it } from 'vitest';
import { decideClaim, type ClaimInput } from './claim.js';

const base: ClaimInput = {
  guestId: 'guest-me',
  studentId: 'student-lucas',
  studentInRoster: true,
  guestSeat: null,
  studentSeat: null,
};

describe('decideClaim', () => {
  it('crée la place d un élève de la classe que personne n a encore pris', () => {
    expect(decideClaim(base)).toEqual({ kind: 'create' });
  });

  it('refuse un élève qui n est pas dans la classe de la séance', () => {
    expect(decideClaim({ ...base, studentInRoster: false })).toEqual({ kind: 'refused', reason: 'not-in-roster' });
  });

  it('refuse un nom tenu par un autre appareil', () => {
    const studentSeat = { participantId: 'participant-lucas', holderGuestId: 'guest-other' };
    expect(decideClaim({ ...base, studentSeat })).toEqual({ kind: 'refused', reason: 'held' });
  });

  it('rend la place d un nom libéré, avec ses réponses', () => {
    const studentSeat = { participantId: 'participant-lucas', holderGuestId: null };
    expect(decideClaim({ ...base, studentSeat })).toEqual({ kind: 'take', participantId: 'participant-lucas' });
  });

  it('rend sa place à l appareil qui tient déjà ce nom', () => {
    const guestSeat = { participantId: 'participant-lucas', studentId: 'student-lucas' };
    const studentSeat = { participantId: 'participant-lucas', holderGuestId: 'guest-me' };
    expect(decideClaim({ ...base, guestSeat, studentSeat })).toEqual({
      kind: 'already-yours',
      participantId: 'participant-lucas',
    });
  });

  it('refuse un second nom à un appareil qui en tient déjà un', () => {
    const guestSeat = { participantId: 'participant-lea', studentId: 'student-lea' };
    expect(decideClaim({ ...base, guestSeat })).toEqual({ kind: 'refused', reason: 'already-seated' });
  });

  it('refuse un second nom même libre, plutôt que de déplacer l appareil', () => {
    const guestSeat = { participantId: 'participant-lea', studentId: 'student-lea' };
    const studentSeat = { participantId: 'participant-lucas', holderGuestId: null };
    expect(decideClaim({ ...base, guestSeat, studentSeat })).toEqual({ kind: 'refused', reason: 'already-seated' });
  });
});
