import { afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { tenantStore } from '@quetzal/core';
import { EvaluationProgressUseCase } from '../application/evaluation-progress.use-case.js';
import { FakeAttemptRepository } from '../application/testing/fake-attempt-repository.js';
import { FakeSessionRepository, sessionOf } from '../application/testing/fake-repositories.js';
import { EvaluationController } from './evaluation.controller.js';

const T0 = 1_700_000_000_000;

/** Spec of step 2, E6: the count « Terminer » confirms with. */
describe('EvaluationController, par HTTP', () => {
  let app: INestApplication;
  let base: string;
  let sessions: FakeSessionRepository;
  let attempts: FakeAttemptRepository;

  beforeAll(async () => {
    await import('@nestjs/platform-express');
  }, 60_000);

  beforeEach(async () => {
    sessions = new FakeSessionRepository();
    attempts = new FakeAttemptRepository(sessions);
    const moduleRef = await Test.createTestingModule({
      controllers: [EvaluationController],
      providers: [{ provide: EvaluationProgressUseCase, useValue: new EvaluationProgressUseCase(sessions, attempts, () => T0) }],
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

  async function get(path: string) {
    const res = await fetch(`${base}${path}`);
    return { status: res.status, body: (await res.json()) as Record<string, unknown> };
  }

  it('says how many students are still writing', async () => {
    sessions.add(sessionOf({
      id: 'session-1', status: 'en-cours', mode: 'evaluation', rosterId: 'roster-1',
      evaluation: { timing: 'none', globalTimeLimit: null, allowGoBack: false },
      participants: [{ id: 'p-1', participantIndex: 1, name: null, score: 0, joinedAt: new Date(0), memberNames: ['Lucas'] }],
    }));
    await attempts.start({ participantId: 'p-1', startedAt: new Date(T0), deadlineAt: null, extraTime: { kind: 'none' } });

    expect(await get('/session-1/composing')).toEqual({ status: 200, body: { composing: 1 } });
  });

  it('answers 409 not_an_evaluation_error for a challenge, and 404 for an unknown session', async () => {
    sessions.add(sessionOf({ id: 'session-1', status: 'en-cours' }));
    expect(await get('/session-1/composing')).toMatchObject({ status: 409, body: { error: 'not_an_evaluation_error' } });
    expect(await get('/nowhere/composing')).toMatchObject({ status: 404, body: { error: 'session_not_found_error' } });
  });
});
