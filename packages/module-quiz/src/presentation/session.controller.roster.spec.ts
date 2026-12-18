import { afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { rooms, tenantStore } from '@quetzal/core';
import { FinishSessionUseCase } from '../application/finish-session.use-case.js';
import { ManageSessionUseCase } from '../application/manage-session.use-case.js';
import { ReleaseStudentUseCase } from '../application/release-student.use-case.js';
import { RunQuestionUseCase } from '../application/run-question.use-case.js';
import { SessionReportUseCase } from '../application/session-report.use-case.js';
import { FakeQuestionBankRepository, FakeSessionRepository, bankOf, sessionOf } from '../application/testing/fake-repositories.js';
import { FakeRosterRepository } from '../application/testing/fake-roster-repository.js';
import { QuizBroadcaster } from './quiz.broadcaster.js';
import { SessionController } from './session.controller.js';
import { fakeServer, remoteSocket } from './testing/doublures-ws.js';

const T0 = 1_700_000_000_000;

describe('SessionController, séance liée à une classe, par HTTP', () => {
  let app: INestApplication;
  let base: string;
  let sessions: FakeSessionRepository;
  let server: ReturnType<typeof fakeServer>;
  let rosters: FakeRosterRepository;

  beforeAll(async () => {
    await import('@nestjs/platform-express');
  }, 60_000);

  beforeEach(async () => {
    sessions = new FakeSessionRepository();
    const banks = new FakeQuestionBankRepository();
    banks.add(bankOf(1));
    const clock = () => T0;
    rosters = new FakeRosterRepository();
    const manage = new ManageSessionUseCase(sessions, banks, rosters);
    const broadcaster = new QuizBroadcaster(manage, new SessionReportUseCase(sessions));
    server = fakeServer();
    broadcaster.attach(server.server);
    const moduleRef = await Test.createTestingModule({
      controllers: [SessionController],
      providers: [
        { provide: ManageSessionUseCase, useValue: manage },
        { provide: RunQuestionUseCase, useValue: new RunQuestionUseCase(sessions, clock) },
        { provide: FinishSessionUseCase, useValue: new FinishSessionUseCase(sessions, clock) },
        { provide: SessionReportUseCase, useValue: new SessionReportUseCase(sessions) },
        { provide: ReleaseStudentUseCase, useValue: new ReleaseStudentUseCase(sessions) },
        { provide: QuizBroadcaster, useValue: broadcaster },
      ],
    }).compile();
    app = moduleRef.createNestApplication({ logger: false });
    app.use((_req: unknown, _res: unknown, next: () => void) => {
      tenantStore.run({ tenantId: 'tenant-1', userId: 'user-elda', requestId: 'test' }, next);
    });
    await app.listen(0, '127.0.0.1');
    base = `${await app.getUrl()}/api/modules/quiz/sessions`;
  });

  afterEach(async () => {
    await app.close();
  });

  async function call(method: string, path: string, body?: unknown) {
    const res = await fetch(`${base}${path}`, {
      method,
      headers: { 'Content-Type': 'application/json' },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    return { status: res.status, body: (await res.json()) as Record<string, unknown> & { error?: string } };
  }

  /** Spec of step 2, E3: the settings of an evaluation reach the use case, which judges them. */
  it('creates an evaluation with its settings', async () => {
    const rosterId = (await rosters.create({ name: 'Seconde B', createdBy: 'user-elda' })).id;
    const r = await call('POST', '', {
      deckId: 'bank-1', mode: 'evaluation', maxParticipants: 60, defaultTimeLimit: null, rosterId,
      evaluationTiming: 'global', globalTimeLimit: 1_200, allowGoBack: true,
    });
    expect([r.status, r.body['evaluation']]).toEqual([201, { timing: 'global', globalTimeLimit: 1_200, allowGoBack: true }]);
  });

  it('répond 404 roster_not_found_error à une séance créée sur une classe inconnue', async () => {
    const r = await call('POST', '', {
      deckId: 'bank-1', mode: 'controle', maxParticipants: 60, defaultTimeLimit: null, rosterId: 'roster-unknown',
    });
    expect([r.status, r.body.error]).toEqual([404, 'roster_not_found_error']);
  });

  it('libère un nom tenu : prévient l appareil, coupe sa sous-salle, puis prévient la salle', async () => {
    sessions.add(sessionOf({ id: 'session-1', rosterId: 'roster-1', status: 'en-cours', participants: [], seats: [] }));
    const seated = await sessions.seatStudent({
      sessionId: 'session-1', participantIndex: 1, studentId: 'student-lucas', guestId: 'g-1', displayName: 'Lucas M.',
    });
    const device = remoteSocket('g-1');
    server.roomSockets.set(rooms.subgroup('quiz', 'session-1', seated.id), [device]);

    const r = await call('POST', '/session-1/students/student-lucas/release');

    expect([r.status, r.body['released']]).toEqual([201, true]);
    expect([device.told, device.cut]).toEqual([['seat-released'], true]);
    expect(server.emis.map((e) => [e.room, e.event])).toEqual([[rooms.session('quiz', 'session-1'), 'session-changed']]);
  });

  it('ne prévient personne pour un nom que personne ne tient', async () => {
    sessions.add(sessionOf({ id: 'session-1', rosterId: 'roster-1', participants: [], seats: [] }));

    const r = await call('POST', '/session-1/students/student-absent/release');

    expect(r.body['released']).toBe(false);
    expect(server.emis).toEqual([]);
    expect(server.disconnectedRooms).toEqual([]);
  });

  it('répond 409 session_without_roster_error sur une séance sans classe', async () => {
    sessions.add(sessionOf({ id: 'session-1', rosterId: null }));

    const r = await call('POST', '/session-1/students/student-lucas/release');

    expect([r.status, r.body.error]).toEqual([409, 'session_without_roster_error']);
  });
});
