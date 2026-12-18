import type { Server, Socket } from 'socket.io';
import { AnswerInAttemptUseCase } from '../../application/answer-in-attempt.use-case.js';
import { AttemptNavigationUseCase } from '../../application/attempt-navigation.use-case.js';
import { SeatKeyUseCase } from '../../application/seat-key.use-case.js';
import { StartAttemptUseCase } from '../../application/start-attempt.use-case.js';
import { FakeAttemptRepository } from '../../application/testing/fake-attempt-repository.js';
import type { FakeSessionRepository } from '../../application/testing/fake-repositories.js';
import { FakeRosterRepository } from '../../application/testing/fake-roster-repository.js';
import { FakeSeatKeys } from '../../application/testing/fake-seat-keys.js';
import { EvaluationMessages } from '../evaluation-messages.js';

/** The gestures of a copy over the doubles, for a gateway whose test is about something else. */
export function copiesOver(sessions: FakeSessionRepository, rosters = new FakeRosterRepository(), now = () => Date.now()) {
  const attempts = new FakeAttemptRepository(sessions);
  return new EvaluationMessages(
    new StartAttemptUseCase(sessions, rosters, attempts, now),
    new AttemptNavigationUseCase(sessions, attempts, now),
    new AnswerInAttemptUseCase(sessions, attempts, now),
    new SeatKeyUseCase(sessions, rosters, new FakeSeatKeys()));
}

/** A socket the server reaches through `fetchSockets()`: what it was told, and whether it was cut. */
export function remoteSocket(guestId: string) {
  const device = {
    data: { guestId },
    told: [] as string[],
    cut: false,
    emit(event: string) {
      device.told.push(event);
      return true;
    },
    disconnect() {
      device.cut = true;
    },
  };
  return device;
}

/** Un serveur socket.io réduit à ce que le diffuseur en utilise : `to(room).emit()` et `in(room)`. */
export function fakeServer(options: { casse?: (event: string) => boolean } = {}) {
  const emis: { room: string; event: string; payload: unknown }[] = [];
  const disconnectedRooms: string[] = [];
  const roomSockets = new Map<string, ReturnType<typeof remoteSocket>[]>();
  const server = {
    to: (room: string) => ({
      emit: (event: string, payload: unknown) => {
        emis.push({ room, event, payload });
        if (options.casse?.(event) === true) throw new Error(`emission cassee : ${event}`);
      },
    }),
    in: (room: string) => ({
      disconnectSockets: () => {
        disconnectedRooms.push(room);
      },
      fetchSockets: async () => roomSockets.get(room) ?? [],
    }),
  };
  return { emis, disconnectedRooms, roomSockets, server: server as unknown as Server };
}

/** Un socket réduit à ce que la passerelle en lit et en appelle. */
export function fauxSocket(data: Record<string, unknown>, query: Record<string, string> = {}) {
  const emis: { event: string; payload: unknown }[] = [];
  const salles: string[] = [];
  const etat = { coupe: false };
  const socket = {
    data,
    handshake: { query },
    emit: (event: string, payload: unknown) => {
      emis.push({ event, payload });
      return true;
    },
    join: async (salle: string) => {
      salles.push(salle);
    },
    disconnect: () => {
      etat.coupe = true;
    },
  };
  return { socket: socket as unknown as Socket, emis, salles, etat };
}

/** Toutes les clés d'une charge, à toute profondeur : une fuite se cache dans un tableau imbriqué. */
export function clesProfondes(valeur: unknown): Set<string> {
  const cles = new Set<string>();
  const visiter = (v: unknown): void => {
    if (Array.isArray(v)) {
      v.forEach(visiter);
      return;
    }
    if (v !== null && typeof v === 'object') {
      for (const [cle, enfant] of Object.entries(v)) {
        cles.add(cle);
        visiter(enfant);
      }
    }
  };
  visiter(valeur);
  return cles;
}
