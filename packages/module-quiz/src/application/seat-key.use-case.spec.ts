import { describe, it, expect } from 'vitest';
import {
  SeatKeyRejectedError,
  SessionClosedToJoinError,
  SessionNotFoundError,
  SessionWithoutRosterError,
} from '../domain/errors.js';
import { SeatKeyUseCase } from './seat-key.use-case.js';
import { FakeSessionRepository, sessionOf } from './testing/fake-repositories.js';
import { FakeRosterRepository } from './testing/fake-roster-repository.js';
import { FakeSeatKeys } from './testing/fake-seat-keys.js';

async function build() {
  const sessions = new FakeSessionRepository();
  const rosters = new FakeRosterRepository();
  const rosterId = (await rosters.create({ name: 'Seconde B', createdBy: 'u-1' })).id;
  const lucas = await rosters.addStudent(rosterId, { firstName: 'Lucas', lastName: 'M.', nameKey: 'lucas m.', extraTime: { kind: 'none' } });
  sessions.add(sessionOf({ status: 'en-cours', rosterId }));
  const seat = await sessions.seatStudent({
    sessionId: 'session-1', participantIndex: 1, studentId: lucas.id, guestId: 'g-old', displayName: 'Lucas M.',
  });
  return { sessions, useCase: new SeatKeyUseCase(sessions, rosters, new FakeSeatKeys()), participantId: seat.id };
}

/** Spec of step 2, E9: a reloaded device takes its name back with the key it kept. */
describe('SeatKeyUseCase', () => {
  it('hands a key to the device holding the name, and none to another', async () => {
    const { useCase, participantId } = await build();
    expect(await useCase.issue({ participantId, guestId: 'g-other' })).toBeNull();
    expect(await useCase.issue({ participantId, guestId: 'g-old' })).toBe('key-2');
  });

  it('passes the name to the reloaded device, with a new key, and names the device it leaves', async () => {
    const { sessions, useCase, participantId } = await build();
    const key = await useCase.issue({ participantId, guestId: 'g-old' });

    const resumed = await useCase.resume({ sessionId: 'session-1', guestId: 'g-new', seatKey: key ?? '' });

    expect(resumed).toEqual({ participantId, seatKey: 'key-2', formerHolderGuestId: 'g-old' });
    expect((await sessions.findById('session-1'))?.seats[0]?.holderGuestId).toBe('g-new');
    expect((await sessions.findParticipantByGuest({ sessionId: 'session-1', guestId: 'g-new' }))?.memberNames).toEqual(['Lucas M.']);
  });

  it('refuses a key used once already, an unknown key, and the key of a released name', async () => {
    const { sessions, useCase, participantId } = await build();
    const key = await useCase.issue({ participantId, guestId: 'g-old' }) ?? '';
    await useCase.resume({ sessionId: 'session-1', guestId: 'g-new', seatKey: key });

    await expect(useCase.resume({ sessionId: 'session-1', guestId: 'g-third', seatKey: key })).rejects.toThrow(SeatKeyRejectedError);
    await expect(useCase.resume({ sessionId: 'session-1', guestId: 'g-third', seatKey: 'forged' })).rejects.toThrow(SeatKeyRejectedError);
    await sessions.releaseStudentSeat({ participantId, holderGuestId: 'g-new' });
    await expect(useCase.resume({ sessionId: 'session-1', guestId: 'g-third', seatKey: 'key-2' })).rejects.toThrow(SeatKeyRejectedError);
  });

  it('refuses a session without a class, a closed one, and an unknown one', async () => {
    const { sessions, useCase, participantId } = await build();
    const key = await useCase.issue({ participantId, guestId: 'g-old' }) ?? '';
    await expect(useCase.resume({ sessionId: 'nowhere', guestId: 'g-new', seatKey: key })).rejects.toThrow(SessionNotFoundError);
    await sessions.setStatus('session-1', 'terminee');
    await expect(useCase.resume({ sessionId: 'session-1', guestId: 'g-new', seatKey: key })).rejects.toThrow(SessionClosedToJoinError);

    const unlinked = new FakeSessionRepository();
    unlinked.add(sessionOf({ status: 'en-cours' }));
    await expect(new SeatKeyUseCase(unlinked, new FakeRosterRepository(), new FakeSeatKeys())
      .resume({ sessionId: 'session-1', guestId: 'g-new', seatKey: key })).rejects.toThrow(SessionWithoutRosterError);
  });
});
