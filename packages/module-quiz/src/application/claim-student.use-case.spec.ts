import { beforeEach, describe, expect, it } from 'vitest';
import {
  GuestAlreadySeatedError,
  SessionWithoutRosterError,
  ParticipantIndexTakenError,
  SessionClosedToJoinError,
  SessionNotFoundError,
  StudentAlreadyHeldError,
  StudentNotInRosterError,
} from '../domain/errors.js';
import type { Participant } from '../domain/ports/session.repository.js';
import { ClaimStudentUseCase } from './claim-student.use-case.js';
import { ReleaseStudentUseCase } from './release-student.use-case.js';
import { FakeRosterRepository } from './testing/fake-roster-repository.js';
import { FakeSessionRepository, sessionOf } from './testing/fake-repositories.js';

type SeatInput = Parameters<FakeSessionRepository['seatStudent']>[0];

/** Someone claims the same student between the read and the write: another device, or the same one tapping twice. */
class SessionsWhereSomeoneClaimsFirst extends FakeSessionRepository {
  attempts = 0;

  constructor(private readonly winnerGuestId: string) {
    super();
  }

  override async seatStudent(input: SeatInput): Promise<Participant> {
    this.attempts += 1;
    if (this.attempts === 1) {
      await super.seatStudent({ ...input, guestId: this.winnerGuestId });
      throw new StudentAlreadyHeldError(input.studentId);
    }
    return super.seatStudent(input);
  }
}

/** Another student takes the same participant index between the read and the write. */
class SessionsWhereAnIndexIsTakenFirst extends FakeSessionRepository {
  attempts = 0;
  readonly triedIndexes: number[] = [];

  override async seatStudent(input: SeatInput): Promise<Participant> {
    this.attempts += 1;
    this.triedIndexes.push(input.participantIndex);
    if (this.attempts === 1) {
      await super.seatStudent({ ...input, studentId: 'student-other', guestId: 'guest-other', displayName: 'Autre' });
      throw new ParticipantIndexTakenError(input.participantIndex);
    }
    return super.seatStudent(input);
  }
}

/** The same device, tapping twice, seats the same student first: the database reports the device's own seat. */
class SessionsWhereTheSameDeviceWinsByItsHolder extends FakeSessionRepository {
  attempts = 0;

  override async seatStudent(input: SeatInput): Promise<Participant> {
    this.attempts += 1;
    if (this.attempts === 1) {
      await super.seatStudent(input);
      throw new GuestAlreadySeatedError(input.studentId);
    }
    return super.seatStudent(input);
  }
}

/** The teacher's second release request, read before the name was taken again, lands after it. */
class SessionsWhereTheNameIsRetakenBeforeTheSecondRelease extends FakeSessionRepository {
  override async releaseStudentSeat(input: { participantId: string; holderGuestId: string }): Promise<boolean> {
    await super.releaseStudentSeat(input);
    await super.takeStudentSeat({ participantId: input.participantId, guestId: 'guest-new-phone', displayName: 'Lucas' });
    return super.releaseStudentSeat(input);
  }
}

/** Another device takes the released name between the read and the conditional write. */
class SessionsWhereARivalTakesTheReleasedName extends FakeSessionRepository {
  override async takeStudentSeat(input: { participantId: string; guestId: string; displayName: string }): Promise<boolean> {
    await super.takeStudentSeat({ ...input, guestId: 'guest-rival' });
    return super.takeStudentSeat(input);
  }
}

describe('ClaimStudentUseCase', () => {
  let rosters: FakeRosterRepository;
  let lucasId: string;
  let leaId: string;
  let rosterId: string;

  beforeEach(async () => {
    rosters = new FakeRosterRepository();
    rosterId = (await rosters.create({ name: 'Seconde B', createdBy: 'user-elda' })).id;
    const none = { kind: 'none' } as const;
    lucasId = (await rosters.addStudent(rosterId, { firstName: 'Lucas', lastName: 'M.', nameKey: 'lucas m.', extraTime: none })).id;
    leaId = (await rosters.addStudent(rosterId, { firstName: 'Léa', lastName: null, nameKey: 'lea', extraTime: none })).id;
  });

  function build<R extends FakeSessionRepository>(sessions: R, overrides: Parameters<typeof sessionOf>[0] = {}) {
    sessions.add(sessionOf({ id: 'session-1', rosterId, status: 'ouverte', participants: [], seats: [], ...overrides }));
    return { sessions, claim: new ClaimStudentUseCase(sessions, rosters), release: new ReleaseStudentUseCase(sessions) };
  }

  it('assoit l élève choisi, sous son nom de la classe', async () => {
    const { sessions, claim } = build(new FakeSessionRepository());

    const place = await claim.execute({ sessionId: 'session-1', guestId: 'guest-1', studentId: lucasId });

    const session = await sessions.findById('session-1');
    expect(place.retour).toBe(false);
    expect(session?.seats).toEqual([{ participantId: place.participantId, studentId: lucasId, holderGuestId: 'guest-1' }]);
    expect(session?.participants.find((p) => p.id === place.participantId)?.memberNames).toEqual(['Lucas M.']);
  });

  it('refuse un nom tenu par un autre appareil', async () => {
    const { claim } = build(new FakeSessionRepository());
    await claim.execute({ sessionId: 'session-1', guestId: 'guest-1', studentId: lucasId });

    await expect(claim.execute({ sessionId: 'session-1', guestId: 'guest-2', studentId: lucasId })).rejects.toThrow(
      StudentAlreadyHeldError,
    );
  });

  it('rend sa place à l appareil qui tient déjà ce nom', async () => {
    const { claim } = build(new FakeSessionRepository());
    const first = await claim.execute({ sessionId: 'session-1', guestId: 'guest-1', studentId: lucasId });

    const again = await claim.execute({ sessionId: 'session-1', guestId: 'guest-1', studentId: lucasId });

    expect(again).toEqual({ participantId: first.participantId, participantIndex: first.participantIndex, retour: true });
  });

  it('refuse un second nom à un appareil qui en tient déjà un', async () => {
    const { claim } = build(new FakeSessionRepository());
    await claim.execute({ sessionId: 'session-1', guestId: 'guest-1', studentId: lucasId });

    await expect(claim.execute({ sessionId: 'session-1', guestId: 'guest-1', studentId: leaId })).rejects.toThrow(
      GuestAlreadySeatedError,
    );
  });

  it('rend à un nom libéré sa place, donc ses réponses', async () => {
    const { sessions, claim, release } = build(new FakeSessionRepository());
    const first = await claim.execute({ sessionId: 'session-1', guestId: 'guest-old-phone', studentId: lucasId });
    await release.execute({ sessionId: 'session-1', studentId: lucasId });

    const back = await claim.execute({ sessionId: 'session-1', guestId: 'guest-new-phone', studentId: lucasId });

    expect(back).toEqual({ participantId: first.participantId, participantIndex: first.participantIndex, retour: true });
    expect((await sessions.findById('session-1'))?.seats).toEqual([
      { participantId: first.participantId, studentId: lucasId, holderGuestId: 'guest-new-phone' },
    ]);
  });

  it('refuse un élève qui n est pas dans la classe de la séance', async () => {
    const { claim } = build(new FakeSessionRepository());
    await expect(claim.execute({ sessionId: 'session-1', guestId: 'guest-1', studentId: 'student-elsewhere' })).rejects.toThrow(
      StudentNotInRosterError,
    );
  });

  it('refuse une séance sans classe, et une séance inconnue', async () => {
    const { claim } = build(new FakeSessionRepository(), { rosterId: null });
    await expect(claim.execute({ sessionId: 'session-1', guestId: 'guest-1', studentId: lucasId })).rejects.toThrow(
      SessionWithoutRosterError,
    );
    await expect(claim.execute({ sessionId: 'session-x', guestId: 'guest-1', studentId: lucasId })).rejects.toThrow(
      SessionNotFoundError,
    );
  });

  it('refuse d asseoir un élève dans une séance terminée', async () => {
    const { claim } = build(new FakeSessionRepository(), { status: 'terminee' });
    await expect(claim.execute({ sessionId: 'session-1', guestId: 'guest-1', studentId: lucasId })).rejects.toThrow(
      SessionClosedToJoinError,
    );
  });

  it('refuse, après relecture, un nom qu un autre appareil a pris pendant l écriture', async () => {
    const { sessions, claim } = build(new SessionsWhereSomeoneClaimsFirst('guest-rival'));

    await expect(claim.execute({ sessionId: 'session-1', guestId: 'guest-1', studentId: lucasId })).rejects.toThrow(
      StudentAlreadyHeldError,
    );
    expect(sessions.attempts).toBe(1);
  });

  it('rend sa place, après relecture, à l appareil qui a gagné la course contre lui-même', async () => {
    const { sessions, claim } = build(new SessionsWhereSomeoneClaimsFirst('guest-1'));

    const place = await claim.execute({ sessionId: 'session-1', guestId: 'guest-1', studentId: lucasId });

    expect(place.retour).toBe(true);
    expect((await sessions.findById('session-1'))?.seats).toHaveLength(1);
  });

  it('rend sa place à l appareil dont le double appui bute sur son propre siège', async () => {
    const { sessions, claim } = build(new SessionsWhereTheSameDeviceWinsByItsHolder());

    const place = await claim.execute({ sessionId: 'session-1', guestId: 'guest-1', studentId: lucasId });

    expect(place.retour).toBe(true);
    expect(sessions.attempts).toBe(1);
  });

  it('refuse, par la base, un second nom à un appareil qui en tient déjà un', async () => {
    const { sessions, claim } = build(new FakeSessionRepository());
    await claim.execute({ sessionId: 'session-1', guestId: 'guest-1', studentId: lucasId });

    await expect(sessions.seatStudent({
      sessionId: 'session-1', participantIndex: 2, studentId: leaId, guestId: 'guest-1', displayName: 'Léa',
    })).rejects.toThrow(GuestAlreadySeatedError);
  });

  it('réessaie au rang suivant quand un autre élève a pris le rang visé', async () => {
    const { sessions, claim } = build(new SessionsWhereAnIndexIsTakenFirst());

    const place = await claim.execute({ sessionId: 'session-1', guestId: 'guest-1', studentId: lucasId });

    expect(sessions.triedIndexes).toEqual([1, 2]);
    expect(place.participantIndex).toBe(2);
  });

  it('refuse un nom libéré qu un autre appareil a repris pendant l écriture', async () => {
    const { claim, release } = build(new SessionsWhereARivalTakesTheReleasedName());
    await claim.execute({ sessionId: 'session-1', guestId: 'guest-old-phone', studentId: lucasId });
    await release.execute({ sessionId: 'session-1', studentId: lucasId });

    await expect(claim.execute({ sessionId: 'session-1', guestId: 'guest-new-phone', studentId: lucasId })).rejects.toThrow(
      StudentAlreadyHeldError,
    );
  });
});

describe('ReleaseStudentUseCase', () => {
  it('libère un nom tenu : l appareil n est plus retrouvé, la place reste', async () => {
    const rosters = new FakeRosterRepository();
    const rosterId = (await rosters.create({ name: 'Seconde B', createdBy: 'user-elda' })).id;
    const lucasId = (await rosters.addStudent(rosterId, { firstName: 'Lucas', lastName: null, nameKey: 'lucas', extraTime: { kind: 'none' } })).id;
    const sessions = new FakeSessionRepository();
    sessions.add(sessionOf({ id: 'session-1', rosterId, status: 'en-cours', participants: [], seats: [] }));
    const place = await new ClaimStudentUseCase(sessions, rosters).execute({ sessionId: 'session-1', guestId: 'guest-1', studentId: lucasId });

    const released = await new ReleaseStudentUseCase(sessions).execute({ sessionId: 'session-1', studentId: lucasId });

    expect(released).toEqual({ participantId: place.participantId, holderGuestId: 'guest-1' });
    expect(await sessions.findParticipantByGuest({ sessionId: 'session-1', guestId: 'guest-1' })).toBeNull();
    const session = await sessions.findById('session-1');
    expect(session?.participants.map((p) => p.id)).toEqual([place.participantId]);
    expect(session?.seats).toEqual([{ participantId: place.participantId, studentId: lucasId, holderGuestId: null }]);
  });

  it('ne libère pas un nom repris par un autre appareil entre la lecture et l écriture', async () => {
    const rosters = new FakeRosterRepository();
    const rosterId = (await rosters.create({ name: 'Seconde B', createdBy: 'user-elda' })).id;
    const lucasId = (await rosters.addStudent(rosterId, { firstName: 'Lucas', lastName: null, nameKey: 'lucas', extraTime: { kind: 'none' } })).id;
    const sessions = new SessionsWhereTheNameIsRetakenBeforeTheSecondRelease();
    sessions.add(sessionOf({ id: 'session-1', rosterId, status: 'en-cours', participants: [], seats: [] }));
    await new ClaimStudentUseCase(sessions, rosters).execute({ sessionId: 'session-1', guestId: 'guest-old-phone', studentId: lucasId });

    const released = await new ReleaseStudentUseCase(sessions).execute({ sessionId: 'session-1', studentId: lucasId });

    expect(released).toBeNull();
    expect((await sessions.findById('session-1'))?.seats[0]?.holderGuestId).toBe('guest-new-phone');
  });

  it('ne fait rien d un nom que personne ne tient', async () => {
    const sessions = new FakeSessionRepository();
    sessions.add(sessionOf({ id: 'session-1', rosterId: 'roster-1', participants: [], seats: [] }));

    expect(await new ReleaseStudentUseCase(sessions).execute({ sessionId: 'session-1', studentId: 'student-absent' })).toBeNull();
  });

  it('refuse une séance sans classe', async () => {
    const sessions = new FakeSessionRepository();
    sessions.add(sessionOf({ id: 'session-1', rosterId: null }));

    await expect(new ReleaseStudentUseCase(sessions).execute({ sessionId: 'session-1', studentId: 'student-1' })).rejects.toThrow(
      SessionWithoutRosterError,
    );
  });
});
