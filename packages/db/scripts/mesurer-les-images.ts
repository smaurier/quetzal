/**
 * Issue #28 : mesure ce que les images pèsent dans la base, et dit si le seuil
 * qui décide du stockage objet a sonné. Lecture seule.
 *
 * Contre la prod, c'est Sylvain qui la lance, avec l'URL de Neon dans
 * l'environnement : `DATABASE_URL='…' pnpm --filter @quetzal/db mesurer:images`.
 * Le transfert réseau mensuel (5 Go sur l'offre gratuite) ne se lit pas en
 * SQL : il se lit dans la console Neon, onglet Usage.
 */
import { rootPrisma } from '../src/index.js';
import { MEGA_OCTET, SEUIL_BASE, SEUIL_IMAGES, verdictDuSeuil } from '../src/mesures/seuil-des-images.js';

interface LigneParModule {
  tenantId: string;
  moduleSlug: string;
  images: number;
  octets: bigint;
}

const enMo = (octets: number) => `${(octets / MEGA_OCTET).toFixed(1)} Mo`;

const lignes = await rootPrisma.$queryRaw<LigneParModule[]>`
  SELECT "tenantId", "moduleSlug", count(*)::int AS images, coalesce(sum(octet_length(bytes)), 0)::bigint AS octets
  FROM "ModuleImage" GROUP BY 1, 2 ORDER BY 1, 2`;
const [base] = await rootPrisma.$queryRaw<{ octets: bigint }[]>`
  SELECT pg_database_size(current_database())::bigint AS octets`;

const octetsDesImages = lignes.reduce((total, ligne) => total + Number(ligne.octets), 0);
const mesure = {
  octetsDesImages,
  octetsDeLaBase: Number(base?.octets ?? 0n),
  locatairesAvecImages: new Set(lignes.map((ligne) => ligne.tenantId)).size,
};

for (const ligne of lignes) {
  console.log(`${ligne.tenantId}  ${ligne.moduleSlug.padEnd(6)}  ${String(ligne.images).padStart(5)} images  ${enMo(Number(ligne.octets))}`);
}
console.log(`images : ${enMo(mesure.octetsDesImages)} (seuil ${enMo(SEUIL_IMAGES)})`);
console.log(`base   : ${enMo(mesure.octetsDeLaBase)} (seuil ${enMo(SEUIL_BASE)})`);
console.log(`locataires avec images : ${String(mesure.locatairesAvecImages)} (seuil 2)`);

const verdict = verdictDuSeuil(mesure);
console.log(verdict.sonne ? `SEUIL SONNÉ : ${verdict.raisons.join(' ; ')}` : 'seuil pas sonné');
await rootPrisma.$disconnect();
