import { beforeEach, describe, expect, it } from 'vitest';
import { rooms } from '@quetzal/core';
import { AnswerQuestionUseCase } from '../application/answer-question.use-case.js';
import { ClaimStudentUseCase } from '../application/claim-student.use-case.js';
import { JoinSessionUseCase } from '../application/join-session.use-case.js';
import { ManageSessionUseCase } from '../application/manage-session.use-case.js';
import { ReleaseStudentUseCase } from '../application/release-student.use-case.js';
import { RunQuestionUseCase } from '../application/run-question.use-case.js';
import { SessionReportUseCase } from '../application/session-report.use-case.js';
import {
  FakeQuestionBankRepository,
  FakeSessionRepository,
  frozenQuestionOf,
  sessionOf,
} from '../application/testing/fake-repositories.js';
import { FakeRosterRepository } from '../application/testing/fake-roster-repository.js';
import { QuizBroadcaster, etatPourLaSalle } from './quiz.broadcaster.js';
import { QuizGateway } from './quiz.gateway.js';
import { clesProfondes, copiesOver, fakeServer, fauxSocket, remoteSocket } from './testing/doublures-ws.js';

const T0 = 1_700_000_000_000;
const room = rooms.session('quiz', 'session-1');
const guest = (guestId: string) => ({ role: 'guest', guestId, displayName: 'Invité', sessionId: 'session-1' });

describe('QuizGateway, séance liée à une classe', () => {
  let sessions: FakeSessionRepository;
  let gateway: QuizGateway;
  let broadcast: ReturnType<typeof fakeServer>['emis'];
  let lucasId: string;
  let leaId: string;

  beforeEach(async () => {
    sessions = new FakeSessionRepository();
    const rosters = new FakeRosterRepository();
    const rosterId = (await rosters.create({ name: 'Seconde B', createdBy: 'user-elda' })).id;
    lucasId = (await rosters.addStudent(rosterId, {
      firstName: 'Lucas', lastName: 'M.', nameKey: 'lucas m.', extraTime: { kind: 'one_third' },
    })).id;
    leaId = (await rosters.addStudent(rosterId, {
      firstName: 'Léa', lastName: null, nameKey: 'lea', extraTime: { kind: 'none' },
    })).id;
    sessions.add(sessionOf({ id: 'session-1', rosterId, status: 'ouverte', participants: [], seats: [] }));

    const manage = new ManageSessionUseCase(sessions, new FakeQuestionBankRepository(), rosters);
    const broadcaster = new QuizBroadcaster(manage, new SessionReportUseCase(sessions));
    const { emis, server } = fakeServer();
    broadcast = emis;
    gateway = new QuizGateway(
      new JoinSessionUseCase(sessions),
      new AnswerQuestionUseCase(sessions, () => T0),
      new RunQuestionUseCase(sessions, () => T0),
      manage,
      broadcaster,
      new ClaimStudentUseCase(sessions, rosters),
      copiesOver(sessions, rosters));
    gateway.afterInit(server);
  });

  function stateOf(emis: readonly { event: string; payload: unknown }[]) {
    const state = emis.filter((e) => e.event === 'state').at(-1)?.payload;
    return state as { participantId: string | null; session: { roster: { studentId: string; display: string; taken: boolean }[] | null } };
  }

  it('attend le nom d un invité, sans le placer ni lui ouvrir de sous-salle', async () => {
    const { socket, emis, salles } = fauxSocket(guest('g-1'));

    await gateway.handleConnection(socket);

    expect(stateOf(emis).participantId).toBeNull();
    expect(stateOf(emis).session.roster).toEqual(expect.arrayContaining([
      { studentId: lucasId, display: 'Lucas M.', taken: false },
      { studentId: leaId, display: 'Léa', taken: false },
    ]));
    expect(salles).toEqual([room]);
    expect((await sessions.findById('session-1'))?.participants).toEqual([]);
  });

  it('ne donne jamais l aménagement d un élève à la salle', async () => {
    const { socket, emis } = fauxSocket(guest('g-1'));

    await gateway.handleConnection(socket);

    expect(stateOf(emis).session.roster).toHaveLength(2);
    const keys = clesProfondes(stateOf(emis));
    for (const leaked of ['extraTime', 'extraTimeKind', 'extraTimePercent', 'kind', 'percent']) {
      expect(keys.has(leaked), leaked).toBe(false);
    }
  });

  it('assoit l élève qui choisit son nom, lui rend son état, et prévient la salle', async () => {
    const { socket, emis, salles } = fauxSocket(guest('g-1'));
    await gateway.handleConnection(socket);

    await gateway.handleClaim({ studentId: lucasId }, socket);

    const participantId = stateOf(emis).participantId;
    expect(participantId).not.toBeNull();
    expect(salles).toContain(rooms.subgroup('quiz', 'session-1', participantId ?? ''));
    const changed = broadcast.filter((e) => e.room === room && e.event === 'session-changed').at(-1)?.payload as
      { roster: { studentId: string; taken: boolean }[] };
    expect(changed.roster.find((s) => s.studentId === lucasId)?.taken).toBe(true);
  });

  it('refuse un nom déjà pris en le disant au seul élève qui le demande', async () => {
    const first = fauxSocket(guest('g-1'));
    const second = fauxSocket(guest('g-2'));
    await gateway.handleConnection(first.socket);
    await gateway.handleConnection(second.socket);
    await gateway.handleClaim({ studentId: lucasId }, first.socket);

    await gateway.handleClaim({ studentId: lucasId }, second.socket);

    expect(second.emis.at(-1)).toEqual({ event: 'claim-refused', payload: { reason: 'StudentAlreadyHeldError' } });
    expect(second.socket.data.participantId).toBeUndefined();
    expect(second.salles).toEqual([room]);
  });

  it('refuse une charge de choix mal formée', async () => {
    const { socket, emis } = fauxSocket(guest('g-1'));
    await gateway.handleConnection(socket);

    await gateway.handleClaim({ student: lucasId }, socket);

    expect(emis.at(-1)).toEqual({ event: 'claim-refused', payload: { reason: 'InvalidClaim' } });
  });

  it('ignore le choix d un socket sans invité, celui de l animatrice', async () => {
    const { socket, emis } = fauxSocket({ role: 'owner', userId: 'user-elda', sessionId: 'session-1' });

    await gateway.handleClaim({ studentId: lucasId }, socket);

    expect(emis).toEqual([]);
    expect((await sessions.findById('session-1'))?.participants).toEqual([]);
  });

  /** Relecture indépendante du 17/12 : la libération tombe entre l'écriture du siège et l'entrée dans la sous-salle. */
  it('coupe l appareil dont le nom est libéré pendant qu il entre dans sa sous-salle', async () => {
    const release = new ReleaseStudentUseCase(sessions);
    const device = fauxSocket(guest('g-1'));
    await gateway.handleConnection(device.socket);
    const join = device.socket.join.bind(device.socket);
    device.socket.join = async (target: string | string[]) => {
      if (target !== room) await release.execute({ sessionId: 'session-1', studentId: lucasId });
      return join(target);
    };

    await gateway.handleClaim({ studentId: lucasId }, device.socket);

    expect(device.emis.at(-1)).toEqual({ event: 'seat-released', payload: {} });
    expect(device.etat.coupe).toBe(true);
    expect(device.socket.data.participantId).toBeUndefined();
  });

  it('coupe, et le dit à lui seul, l appareil qui répond pour un nom qu il ne tient plus', async () => {
    sessions.add(sessionOf({
      id: 'session-1',
      rosterId: 'roster-1',
      status: 'en-cours',
      mode: 'controle',
      questions: [frozenQuestionOf(1, { id: 'sq-1', openedAt: new Date(T0), deadlineAt: null, timeLimitResolved: null })],
      participants: [{ id: 'p-lucas', participantIndex: 1, name: null, score: 0, joinedAt: new Date(0), memberNames: ['Lucas M.'] }],
      seats: [{ participantId: 'p-lucas', studentId: lucasId, holderGuestId: 'g-new' }],
    }));
    const stale = fauxSocket({ ...guest('g-old'), participantId: 'p-lucas' });

    await gateway.handleAnswer({ sessionQuestionId: 'sq-1', optionId: 'o-juste-1' }, stale.socket);

    expect(stale.emis).toEqual([{ event: 'seat-released', payload: {} }]);
    expect(stale.etat.coupe).toBe(true);
    expect(broadcast.filter((e) => e.room.includes('p-lucas'))).toEqual([]);
    expect(await sessions.answersFor('sq-1')).toHaveLength(0);
  });

  it('rend sa place à l appareil qui tient un nom quand il se reconnecte', async () => {
    const first = fauxSocket(guest('g-1'));
    await gateway.handleConnection(first.socket);
    await gateway.handleClaim({ studentId: lucasId }, first.socket);
    const seated = stateOf(first.emis).participantId;

    const again = fauxSocket(guest('g-1'));
    await gateway.handleConnection(again.socket);

    expect(stateOf(again.emis).participantId).toBe(seated);
    expect(again.salles).toContain(rooms.subgroup('quiz', 'session-1', seated ?? ''));
  });
});

describe('etatPourLaSalle, la classe', () => {
  it('ne recopie de chaque élève que son nom et s il est pris, quoi que porte la vue', () => {
    const seatWithMore = { studentId: 's-1', display: 'Lucas', taken: true, extraTime: { kind: 'one_third' } };
    const state = etatPourLaSalle({ session: sessionOf({ rosterId: 'roster-1' }), scoresVisibles: new Map(), roster: [seatWithMore] });

    expect(state.roster).toEqual([{ studentId: 's-1', display: 'Lucas', taken: true }]);
  });

  it('donne une classe nulle à une séance sans classe', () => {
    expect(etatPourLaSalle({ session: sessionOf(), scoresVisibles: new Map(), roster: null }).roster).toBeNull();
  });
});

describe('QuizBroadcaster, libération d un nom', () => {
  /**
   * Seconde relecture du 17/12 : couper toute la sous-salle coupait aussi un nouvel appareil qui
   * venait de reprendre le nom. Seuls les appareils du porteur libéré sont prévenus et coupés.
   */
  it('prévient et coupe les seuls appareils du porteur libéré, jamais le nouveau', async () => {
    const sessions = new FakeSessionRepository();
    const broadcaster = new QuizBroadcaster(
      new ManageSessionUseCase(sessions, new FakeQuestionBankRepository(), new FakeRosterRepository()),
      new SessionReportUseCase(sessions));
    const { emis, roomSockets, server } = fakeServer();
    broadcaster.attach(server);
    const oldDevice = remoteSocket('g-old');
    const newDevice = remoteSocket('g-new');
    roomSockets.set(rooms.subgroup('quiz', 'session-1', 'participant-lucas'), [oldDevice, newDevice]);

    await broadcaster.studentReleased('session-1', 'participant-lucas', 'g-old');

    expect([oldDevice.told, oldDevice.cut]).toEqual([['seat-released'], true]);
    expect([newDevice.told, newDevice.cut]).toEqual([[], false]);
    expect(emis).toEqual([]);
  });
});
