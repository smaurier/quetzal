import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { ensureTestPostgres, resetTestDatabase, seedTenant } from '@quetzal/core/testing/index';
import { getTenantScopedPrisma, tenantStore } from '@quetzal/core';
import { newId } from '@quetzal/db';
import { PrismaRosterRepository } from './prisma-roster.repository.js';

function inTenant<T>(tenantId: string, userId: string, fn: () => Promise<T>): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    tenantStore.run({ tenantId, userId, requestId: 'test' }, () => fn().then(resolve, reject));
  });
}

/**
 * Spec of step 2, E10: an answer is written in an interactive transaction. No module used one
 * before, and the scoped client is a Prisma query extension: this proves the transaction keeps
 * the tenant boundary before anything relies on it.
 */
describe('the tenant-scoped client inside an interactive transaction (integration)', () => {
  beforeAll(async () => { await ensureTestPostgres(); });
  beforeEach(async () => { await resetTestDatabase(); });

  it('reads only the current tenant and refuses to write into another one', async () => {
    const a = await seedTenant('A');
    const b = await seedTenant('B');
    const rosterOfB = await inTenant(b.tenantId, b.ownerId, () =>
      new PrismaRosterRepository().create({ name: 'Classe de B', createdBy: b.ownerId }));
    await inTenant(a.tenantId, a.ownerId, () =>
      new PrismaRosterRepository().create({ name: 'Classe de A', createdBy: a.ownerId }));

    await inTenant(a.tenantId, a.ownerId, async () => {
      const seen = await getTenantScopedPrisma().$transaction(async (tx) => {
        const names = (await tx.quiz_Roster.findMany({ select: { name: true } })).map((roster) => roster.name);
        const renamedInB = await tx.quiz_Roster.updateMany({ where: { id: rosterOfB.id }, data: { name: 'volé' } });
        return { names, renamedInB: renamedInB.count };
      });
      expect(seen).toEqual({ names: ['Classe de A'], renamedInB: 0 });

      await expect(getTenantScopedPrisma().$transaction((tx) =>
        tx.quiz_Roster.create({ data: { id: newId(), tenantId: b.tenantId, name: 'intrus', createdBy: a.ownerId } }),
      )).rejects.toThrow(/tenant/i);
    });
  });
});
