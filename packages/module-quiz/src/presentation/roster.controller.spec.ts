import { afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { tenantStore } from '@quetzal/core';
import { ManageRosterUseCase } from '../application/manage-roster.use-case.js';
import { FakeRosterRepository } from '../application/testing/fake-roster-repository.js';
import { RosterController } from './roster.controller.js';

/**
 * Through a REAL Nest application, like `SessionController`: what is proven here is that the error
 * filter is wired on the controller. A right filter left out of `@UseFilters` would answer 500 here.
 */
describe('RosterController, par HTTP', () => {
  let app: INestApplication;
  let base: string;
  let repository: FakeRosterRepository;

  beforeAll(async () => {
    await import('@nestjs/platform-express');
  }, 60_000);

  beforeEach(async () => {
    const moduleRef = await Test.createTestingModule({
      controllers: [RosterController],
      providers: [{ provide: ManageRosterUseCase, useValue: new ManageRosterUseCase((repository = new FakeRosterRepository())) }],
    }).compile();
    app = moduleRef.createNestApplication({ logger: false });
    app.use((_req: unknown, _res: unknown, next: () => void) => {
      tenantStore.run({ tenantId: 'tenant-1', userId: 'user-elda', requestId: 'test' }, next);
    });
    await app.listen(0, '127.0.0.1');
    base = `${await app.getUrl()}/api/modules/quiz/rosters`;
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

  async function aRoster(): Promise<string> {
    const created = await call('POST', '', { name: 'Seconde B' });
    return String(created.body['id']);
  }

  const lucas = { firstName: 'Lucas', lastName: 'M.', extraTimeKind: 'one_third', extraTimePercent: null };

  it('crée une classe, y ajoute un élève, et relit les deux', async () => {
    const rosterId = await aRoster();

    const added = await call('POST', `/${rosterId}/students`, lucas);
    const list = await call('GET', '');
    const roster = await call('GET', `/${rosterId}`);

    expect(added.status).toBe(201);
    expect(list.body['rosters']).toEqual([{ id: rosterId, name: 'Seconde B', studentCount: 1 }]);
    expect(roster.body['students']).toEqual([
      expect.objectContaining({ display: 'Lucas M.', extraTime: { kind: 'one_third' }, participationCount: 0 }),
    ]);
  });

  it('répond 409 student_name_taken_error à un nom que la classe a déjà', async () => {
    const rosterId = await aRoster();
    await call('POST', `/${rosterId}/students`, lucas);

    const r = await call('POST', `/${rosterId}/students`, { ...lucas, firstName: 'lucas', lastName: 'm.' });

    expect(r.status).toBe(409);
    expect(r.body.error).toBe('student_name_taken_error');
  });

  it('répond 400 avec le code du domaine à un prénom vide et à un aménagement invalide', async () => {
    const rosterId = await aRoster();

    const emptyName = await call('POST', `/${rosterId}/students`, { ...lucas, firstName: '  ' });
    const noPercent = await call('POST', `/${rosterId}/students`, { ...lucas, extraTimeKind: 'custom' });

    expect([emptyName.status, emptyName.body.error]).toEqual([400, 'invalid_student_name_error']);
    expect([noPercent.status, noPercent.body.error]).toEqual([400, 'invalid_extra_time_error']);
  });

  it('répond 404 à une classe inconnue et à l élève d une autre classe', async () => {
    const rosterId = await aRoster();
    const otherId = await aRoster();
    const stranger = await call('POST', `/${otherId}/students`, lucas);

    const unknownRoster = await call('GET', '/roster-unknown');
    const wrongRoster = await call('DELETE', `/${rosterId}/students/${String(stranger.body['id'])}`);

    expect([unknownRoster.status, unknownRoster.body.error]).toEqual([404, 'roster_not_found_error']);
    expect([wrongRoster.status, wrongRoster.body.error]).toEqual([404, 'student_not_found_error']);
  });

  it('modifie un élève, puis le supprime', async () => {
    const rosterId = await aRoster();
    const added = await call('POST', `/${rosterId}/students`, lucas);
    const studentId = String(added.body['id']);

    const patched = await call('PATCH', `/${rosterId}/students/${studentId}`, {
      ...lucas, extraTimeKind: 'custom', extraTimePercent: 50,
    });
    const afterPatch = await call('GET', `/${rosterId}`);
    const removed = await call('DELETE', `/${rosterId}/students/${studentId}`);
    const afterDelete = await call('GET', `/${rosterId}`);

    expect(patched.status).toBe(200);
    expect(afterPatch.body['students']).toEqual([expect.objectContaining({ extraTime: { kind: 'custom', percent: 50 } })]);
    expect(removed.status).toBe(200);
    expect(afterDelete.body['students']).toEqual([]);
  });

  it('renomme puis supprime une classe', async () => {
    const rosterId = await aRoster();

    await call('PATCH', `/${rosterId}`, { name: 'Terminale' });
    const renamed = await call('GET', `/${rosterId}`);
    await call('DELETE', `/${rosterId}`);
    const gone = await call('GET', `/${rosterId}`);

    expect(renamed.body['name']).toBe('Terminale');
    expect(gone.status).toBe(404);
  });

  it('répond 400 à une classe sans nom', async () => {
    expect((await call('POST', '', { name: '   ' })).status).toBe(400);
  });

  it('répond 409 roster_in_use_error à la suppression d une classe qu une séance en cours utilise', async () => {
    const rosterId = await aRoster();
    repository.liveRosterIds.add(rosterId);

    const r = await call('DELETE', `/${rosterId}`);

    expect([r.status, r.body.error]).toEqual([409, 'roster_in_use_error']);
  });
});
