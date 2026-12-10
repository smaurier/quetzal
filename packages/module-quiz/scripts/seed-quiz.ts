import { rootPrisma } from '@quetzal/db';
import { manifest } from '../src/manifest.js';

/**
 * Active le quiz pour un locataire. Idempotent : relancé, il ne crée rien de
 * plus.
 *
 * ⛔ Sans lui, AUCUN élève n'entre : `POST /api/guest-token` refuse tout
 * module sans ligne `TenantModule` active (« Module not active for tenant »),
 * alors que les routes de rédaction, elles, répondent. Une banque se crée donc
 * très bien et la séance reste fermée à toute la classe.
 *
 * ⚠️ Aucun déploiement ne le lance : comme celui du loto, il se joue une fois
 * par locataire, à la main, contre la base visée.
 */
async function main(): Promise<void> {
  const tenantSlug = process.env['SEED_TENANT_SLUG'] ?? 'default';
  const organization = await rootPrisma.organization.findFirst({ where: { slug: tenantSlug } });
  if (organization === null) throw new Error(`Locataire introuvable : ${tenantSlug}`);

  // Le catalogue d'abord : `TenantModule.moduleSlug` le référence (P2003
  // sinon), et l'API ne l'écrit qu'à son démarrage.
  await rootPrisma.module.upsert({
    where: { slug: manifest.slug },
    create: {
      slug: manifest.slug,
      version: manifest.version,
      contractVersion: manifest.contractVersion,
      enabledByDefault: manifest.enabledByDefault,
      metadata: { name: manifest.name },
    },
    update: { version: manifest.version, contractVersion: manifest.contractVersion },
  });

  await rootPrisma.tenantModule.upsert({
    where: { tenantId_moduleSlug: { tenantId: organization.id, moduleSlug: manifest.slug } },
    create: { tenantId: organization.id, moduleSlug: manifest.slug, enabled: true },
    update: { enabled: true },
  });

  console.log(`[seed:quiz] module actif pour ${tenantSlug}`);
}

await main();
await rootPrisma.$disconnect();
