import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { ensureTestPostgres, resetTestDatabase, seedTenant } from '@quetzal/core/testing/index';
import { getTenantScopedPrisma, tenantStore } from '@quetzal/core';
import { newId } from '@quetzal/db';
import { StudentNameTakenError } from '../domain/errors.js';
import type { StudentDraft } from '../domain/ports/roster.repository.js';
import { studentName } from '../domain/student-name.js';
import { PrismaRosterRepository } from './prisma-roster.repository.js';

function inTenant<T>(tenantId: string, userId: string, fn: () => Promise<T>): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    tenantStore.run({ tenantId, userId, requestId: 'test' }, () => fn().then(resolve, reject));
  });
}

/** The scoped client, to write what the port cannot: sessions and participants pointing at a student. */
function raw() {
  return getTenantScopedPrisma() as unknown as {
    quiz_Session: {
      create(args: unknown): Promise<unknown>;
      findFirst(args: unknown): Promise<{ tenantId: string; rosterId: string | null } | null>;
    };
    quiz_Participant: { create(args: unknown): Promise<unknown>; count(args?: unknown): Promise<number> };
    quiz_Student: { create(args: unknown): Promise<unknown> };
  };
}

function draft(firstName: string, lastName: string | null, extraTime: StudentDraft['extraTime'] = { kind: 'none' }): StudentDraft {
  const name = studentName(firstName, lastName);
  return { firstName: name.firstName, lastName: name.lastName, nameKey: name.key, extraTime };
}

async function sessionOn(rosterId: string, ownerId: string, status = 'ouverte'): Promise<string> {
  const id = newId();
  await raw().quiz_Session.create({
    data: { id, rosterId, mode: 'controle', status, maxParticipants: 60, joinCode: id.slice(-8), createdBy: ownerId },
  });
  return id;
}

async function seat(sessionId: string, studentId: string, participantIndex: number): Promise<void> {
  await raw().quiz_Participant.create({ data: { id: newId(), sessionId, participantIndex, studentId } });
}

describe('PrismaRosterRepository (intégration)', () => {
  beforeAll(async () => { await ensureTestPostgres(); });
  beforeEach(async () => { await resetTestDatabase(); });

  it('crée une classe et la relit avec ses élèves intacts', async () => {
    const { tenantId, ownerId } = await seedTenant();
    const repo = new PrismaRosterRepository();

    const reread = await inTenant(tenantId, ownerId, async () => {
      const roster = await repo.create({ name: 'Seconde B', createdBy: ownerId });
      await repo.addStudent(roster.id, draft('Lucas', 'M.', { kind: 'custom', percent: 50 }));
      await repo.addStudent(roster.id, draft('Léa', null, { kind: 'one_third' }));
      return repo.findById(roster.id);
    });

    expect(reread?.name).toBe('Seconde B');
    expect(reread?.students).toHaveLength(2);
    expect(reread?.students).toEqual(expect.arrayContaining([
      expect.objectContaining({ firstName: 'Lucas', lastName: 'M.', display: 'Lucas M.', extraTime: { kind: 'custom', percent: 50 }, participationCount: 0 }),
      expect.objectContaining({ firstName: 'Léa', lastName: null, display: 'Léa', extraTime: { kind: 'one_third' }, participationCount: 0 }),
    ]));
  });

  it('liste les classes avec leur nombre d élèves', async () => {
    const { tenantId, ownerId } = await seedTenant();
    const repo = new PrismaRosterRepository();

    const rosters = await inTenant(tenantId, ownerId, async () => {
      const full = await repo.create({ name: 'Seconde B', createdBy: ownerId });
      await repo.create({ name: 'Seconde C', createdBy: ownerId });
      await repo.addStudent(full.id, draft('Lucas', null));
      await repo.addStudent(full.id, draft('Léa', null));
      return repo.list();
    });

    expect(rosters).toEqual(expect.arrayContaining([
      expect.objectContaining({ name: 'Seconde B', studentCount: 2 }),
      expect.objectContaining({ name: 'Seconde C', studentCount: 0 }),
    ]));
  });

  it('refuse par la base deux élèves de même clé dans une classe, pas dans deux', async () => {
    const { tenantId, ownerId } = await seedTenant();
    const repo = new PrismaRosterRepository();

    await inTenant(tenantId, ownerId, async () => {
      const b = await repo.create({ name: 'Seconde B', createdBy: ownerId });
      const c = await repo.create({ name: 'Seconde C', createdBy: ownerId });
      await repo.addStudent(b.id, draft('Léa', 'M.'));
      await expect(repo.addStudent(b.id, draft('lea', 'm.'))).rejects.toThrow(StudentNameTakenError);
      await expect(repo.addStudent(c.id, draft('Léa', 'M.'))).resolves.toBeDefined();
    });
  });

  it('modifie un élève, et refuse par la base la clé d un autre', async () => {
    const { tenantId, ownerId } = await seedTenant();
    const repo = new PrismaRosterRepository();

    const reread = await inTenant(tenantId, ownerId, async () => {
      const roster = await repo.create({ name: 'Seconde B', createdBy: ownerId });
      await repo.addStudent(roster.id, draft('Léa', 'M.'));
      const lucas = await repo.addStudent(roster.id, draft('Lucas', null));
      await repo.updateStudent(lucas.id, draft('Lucas', 'Mo.', { kind: 'one_third' }));
      await expect(repo.updateStudent(lucas.id, draft('Léa', 'M.'))).rejects.toThrow(StudentNameTakenError);
      return repo.findById(roster.id);
    });

    expect(reread?.students).toEqual(expect.arrayContaining([
      expect.objectContaining({ display: 'Lucas Mo.', extraTime: { kind: 'one_third' } }),
    ]));
  });

  it('refuse par sa CHECK un pourcentage posé sur une autre forme que custom', async () => {
    const { tenantId, ownerId } = await seedTenant();
    const repo = new PrismaRosterRepository();

    await inTenant(tenantId, ownerId, async () => {
      const roster = await repo.create({ name: 'Seconde B', createdBy: ownerId });
      const write = raw().quiz_Student.create({
        data: { id: newId(), rosterId: roster.id, firstName: 'Lucas', nameKey: 'lucas', extraTimeKind: 'none', extraTimePercent: 20 },
      });
      await expect(write).rejects.toThrow(/Quiz_Student_extraTimePercent_check/);
    });
  });

  it('compte les participations d un élève, et les supprime avec lui', async () => {
    const { tenantId, ownerId } = await seedTenant();
    const repo = new PrismaRosterRepository();

    await inTenant(tenantId, ownerId, async () => {
      const roster = await repo.create({ name: 'Seconde B', createdBy: ownerId });
      const lucas = await repo.addStudent(roster.id, draft('Lucas', null));
      const lea = await repo.addStudent(roster.id, draft('Léa', null));
      await seat(await sessionOn(roster.id, ownerId), lucas.id, 1);
      await seat(await sessionOn(roster.id, ownerId), lucas.id, 1);

      const before = await repo.findById(roster.id);
      expect(before?.students.find((s) => s.id === lucas.id)?.participationCount).toBe(2);
      expect(before?.students.find((s) => s.id === lea.id)?.participationCount).toBe(0);

      await repo.deleteStudent(lucas.id);
      expect(await raw().quiz_Participant.count()).toBe(0);
      expect((await repo.findById(roster.id))?.students.map((s) => s.id)).toEqual([lea.id]);
    });
  });

  it('supprime une classe, ses élèves et leurs participations, et garde la séance sans toucher son locataire', async () => {
    const { tenantId, ownerId } = await seedTenant();
    const repo = new PrismaRosterRepository();

    await inTenant(tenantId, ownerId, async () => {
      const roster = await repo.create({ name: 'Seconde B', createdBy: ownerId });
      const lucas = await repo.addStudent(roster.id, draft('Lucas', null));
      const sessionId = await sessionOn(roster.id, ownerId);
      await seat(sessionId, lucas.id, 1);

      await repo.delete(roster.id);

      expect(await repo.findById(roster.id)).toBeNull();
      expect(await raw().quiz_Participant.count()).toBe(0);
      expect(await raw().quiz_Session.findFirst({ where: { id: sessionId } })).toEqual(
        expect.objectContaining({ tenantId, rosterId: null }),
      );
    });
  });

  it('cloisonne les classes par locataire', async () => {
    const a = await seedTenant();
    const b = await seedTenant();
    const repo = new PrismaRosterRepository();

    const rosterA = await inTenant(a.tenantId, a.ownerId, async () => {
      const roster = await repo.create({ name: 'Classe de A', createdBy: a.ownerId });
      await repo.addStudent(roster.id, draft('Lucas', null));
      return roster;
    });

    await inTenant(b.tenantId, b.ownerId, async () => {
      expect(await repo.list()).toEqual([]);
      expect(await repo.findById(rosterA.id)).toBeNull();
      await repo.delete(rosterA.id);
    });

    const untouched = await inTenant(a.tenantId, a.ownerId, () => repo.findById(rosterA.id));
    expect(untouched?.students).toHaveLength(1);
  });

  /** Seconde relecture du 17/12 : une séance en brouillon liée se délierait sans rien dire. */
  it('dit si une séance non terminée se sert d une classe ou d un élève, brouillon compris', async () => {
    const { tenantId, ownerId } = await seedTenant();
    const repo = new PrismaRosterRepository();

    await inTenant(tenantId, ownerId, async () => {
      const live = await repo.create({ name: 'Seconde B', createdBy: ownerId });
      const past = await repo.create({ name: 'Seconde C', createdBy: ownerId });
      const lucas = await repo.addStudent(live.id, draft('Lucas', null));
      const lea = await repo.addStudent(live.id, draft('Léa', null));
      const zoe = await repo.addStudent(past.id, draft('Zoé', null));
      await seat(await sessionOn(live.id, ownerId, 'en-cours'), lucas.id, 1);
      await seat(await sessionOn(past.id, ownerId, 'terminee'), zoe.id, 1);

      const draftRoster = await repo.create({ name: 'Seconde D', createdBy: ownerId });
      await sessionOn(draftRoster.id, ownerId, 'brouillon');

      expect(await repo.inUnfinishedSession(live.id)).toBe(true);
      expect(await repo.inUnfinishedSession(draftRoster.id)).toBe(true);
      expect(await repo.inUnfinishedSession(past.id)).toBe(false);
      expect(await repo.seatedInUnfinishedSession(lucas.id)).toBe(true);
      expect(await repo.seatedInUnfinishedSession(lea.id)).toBe(false);
      expect(await repo.seatedInUnfinishedSession(zoe.id)).toBe(false);
    });
  });
});
