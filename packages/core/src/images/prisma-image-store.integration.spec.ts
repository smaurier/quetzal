/**
 * ⛔ LES QUATRE IMPORTS CI-DESSOUS SONT RELATIFS, ET CE N'EST PAS UN DÉTAIL DE
 * STYLE. Les écrire `@quetzal/core` ou `@quetzal/core/testing/index` compile,
 * passe le lint, et fait échouer les sept tests en
 * `TenantContextMissingError` sans jamais dire pourquoi.
 *
 * La raison, mesurée depuis ce dossier : un paquet qui déclare `exports` peut
 * s'importer par son propre nom (auto-résolution Node), et
 * `import.meta.resolve('@quetzal/core')` rend alors `…/packages/core/dist/index.js`.
 * Le `tenantStore` du test viendrait donc de `dist/tenant/tenant-context.js`
 * pendant que l'adaptateur sous test lit `src/tenant/tenant-context.ts` : DEUX
 * `AsyncLocalStorage` distincts, et un contexte posé par le test que le code
 * testé ne voit pas. Avec, en prime, un `dist/` qui peut être périmé.
 *
 * Le voisin `../tenant/tenant-scoped-client.integration.spec.ts` suit la même
 * règle, pour la même raison. Piège trouvé en remontant ce port (issue #28).
 */
import { describe, it, expect, beforeAll, beforeEach } from 'vitest';
import { ensureTestPostgres, resetTestDatabase, seedTenant } from '../testing/index.js';
import { tenantStore } from '../tenant/tenant-context.js';
import { getTenantScopedPrisma } from '../tenant/scoped-prisma.js';
import { newId } from '@quetzal/db';
import { PrismaCardImageStore } from './prisma-image-store.js';
import type { ImageReferenceProvider } from './image-store.js';

/**
 * Même forme que le `LotoPrisma` de `prisma-image-store.ts`, qu'elle imite :
 * arguments en `Record<string, unknown>`, et le client Prisma cloisonné n'est
 * pas typé plus finement parce que `@prisma/client` n'est qu'une
 * `devDependency` du noyau, choix délibéré pour ne pas coupler le noyau à la
 * surface complète du client généré.
 */
interface LotoDeckCardPrisma {
  loto_Deck: { create(args: Record<string, unknown>): Promise<unknown> };
  loto_Card: {
    createMany(args: Record<string, unknown>): Promise<unknown>;
    findMany(args: Record<string, unknown>): Promise<{ imageId: string | null }[]>;
  };
}

/** Exécute une fonction dans un contexte locataire, comme le feraient les middlewares. */
function inTenant<T>(tenantId: string, userId: string, fn: () => Promise<T>): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    tenantStore.run({ tenantId, userId, requestId: 'test' }, () => fn().then(resolve, reject));
  });
}

/**
 * Ce que le module loto porte desormais lui-meme
 * (`module-loto/src/infrastructure/loto-image-references.ts`), recopie ici a la
 * main. Le noyau ne peut pas importer un module (CLAUDE.md §3, sens interdit),
 * et ces tests veulent un consommateur qui REFERENCE vraiment en base, pas une
 * doublure qui se contente de le dire.
 */
const referencesDesCartesDeLoto: ImageReferenceProvider = {
  moduleSlug: 'loto',
  async referencedImageIds(): Promise<readonly string[]> {
    const prisma = getTenantScopedPrisma() as unknown as LotoDeckCardPrisma;
    const cartes = await prisma.loto_Card.findMany({
      where: { imageId: { not: null } },
      select: { imageId: true },
    });
    return [
      ...new Set(cartes.map((carte) => carte.imageId).filter((id): id is string => id !== null)),
    ];
  },
};

const PNG = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10, 1, 2, 3]);

describe('PrismaCardImageStore (intégration)', () => {
  beforeAll(async () => { await ensureTestPostgres(); });
  beforeEach(async () => { await resetTestDatabase(); });

  it('stocke une image et la relit par son empreinte', async () => {
    const { tenantId, ownerId } = await seedTenant();
    const store = new PrismaCardImageStore([], 'loto');

    const stored = await inTenant(tenantId, ownerId, () => store.put({ mimeType: 'image/webp', bytes: PNG }));
    expect(stored.contentHash).toHaveLength(64);

    const found = await inTenant(tenantId, ownerId, () => store.findByHash(stored.contentHash));
    expect(found?.mimeType).toBe('image/webp');
    expect(Array.from(found?.bytes ?? [])).toEqual(Array.from(PNG));
  });

  /**
   * Issue #127. Une balise `<img>` n'envoie jamais de jeton, donc la route de
   * lecture n'a pas de locataire : la lecture cloisonnée levait
   * `TenantContextMissingError`, rendu en 401, et AUCUNE image de module ne
   * s'affichait dans un navigateur. L'empreinte suffit : la connaître suppose
   * d'avoir déjà le contenu.
   */
  it('relit une image par son empreinte hors de tout locataire', async () => {
    const { tenantId, ownerId } = await seedTenant();
    const store = new PrismaCardImageStore([], 'loto');
    const stored = await inTenant(tenantId, ownerId, () => store.put({ mimeType: 'image/webp', bytes: PNG }));

    const found = await store.findByHash(stored.contentHash);
    expect(found?.mimeType).toBe('image/webp');
    expect(Array.from(found?.bytes ?? [])).toEqual(Array.from(PNG));
  });

  it('ne rend rien pour une empreinte inconnue, hors de tout locataire', async () => {
    expect(await new PrismaCardImageStore([], 'loto').findByHash('0'.repeat(64))).toBeNull();
  });

  it('déduplique : le même contenu deux fois ne crée qu une ligne', async () => {
    const { tenantId, ownerId } = await seedTenant();
    const store = new PrismaCardImageStore([], 'loto');

    const first = await inTenant(tenantId, ownerId, () => store.put({ mimeType: 'image/webp', bytes: PNG }));
    const second = await inTenant(tenantId, ownerId, () => store.put({ mimeType: 'image/webp', bytes: PNG }));

    expect(second.id).toBe(first.id);
  });

  /**
   * ⛔ Décision du 10/12 (Sylvain, #127) : la LECTURE par empreinte n'est plus
   * cloisonnée. Ce test affirmait l'inverse ; il est remplacé, pas supprimé en
   * silence. Une adresse avec le locataire dedans circulerait tout autant, et
   * connaître l'empreinte suppose d'avoir déjà le contenu.
   */
  it('relit l image d un autre locataire par son empreinte', async () => {
    const { tenantId, ownerId } = await seedTenant();
    const store = new PrismaCardImageStore([], 'loto');
    const stored = await inTenant(tenantId, ownerId, () => store.put({ mimeType: 'image/webp', bytes: PNG }));

    const other = await seedTenant();
    const lue = await inTenant(other.tenantId, other.ownerId, () => store.findByHash(stored.contentHash));
    expect(lue?.contentHash).toBe(stored.contentHash);
  });

  /**
   * Le cloisonnement qui compte, lui, reste : chaque locataire possède SA
   * ligne. Partagée, le ramassage de l'un détruirait l'image de l'autre.
   */
  it('donne a chaque locataire sa propre ligne pour un meme contenu', async () => {
    const a = await seedTenant();
    const b = await seedTenant();
    const store = new PrismaCardImageStore([], 'loto');

    const chezA = await inTenant(a.tenantId, a.ownerId, () => store.put({ mimeType: 'image/webp', bytes: PNG }));
    const chezB = await inTenant(b.tenantId, b.ownerId, () => store.put({ mimeType: 'image/webp', bytes: PNG }));

    expect(chezB.contentHash).toBe(chezA.contentHash);
    expect(chezB.id).not.toBe(chezA.id);
  });
});

/**
 * Issue #27, et le piège qu'elle ne nommait pas.
 *
 * `Loto_CardImage` est dédupliquée par empreinte (`@@unique([contentHash,
 * tenantId])`), donc une même image sert plusieurs cartes, dans plusieurs jeux.
 * « Les images du jeu » n'existe donc pas comme ensemble, et une suppression en
 * cascade détruirait l'image d'un voisin encore vivant.
 *
 * C'est pour ça que ces tests vivent ici et pas au niveau du cas d'usage :
 * seule une vraie base peut dire ce que le ramassage garde et ce qu'il détruit.
 * La doublure, elle, ne garde que le MOMENT de l'appel.
 */
describe('PrismaCardImageStore.deleteOrphans (intégration)', () => {
  beforeAll(async () => { await ensureTestPostgres(); });
  beforeEach(async () => { await resetTestDatabase(); });

  const AUTRE = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10, 9, 9, 9]);

  it('supprime une image que plus aucune carte ne référence', async () => {
    const { tenantId, ownerId } = await seedTenant();
    const store = new PrismaCardImageStore([referencesDesCartesDeLoto], 'loto');

    const image = await inTenant(tenantId, ownerId, () => store.put({ mimeType: 'image/webp', bytes: PNG }));

    const supprimees = await inTenant(tenantId, ownerId, () => store.deleteOrphans());

    expect(supprimees).toBe(1);
    expect(await inTenant(tenantId, ownerId, () => store.findByHash(image.contentHash))).toBeNull();
  });

  /**
   * LE test de cette issue. Un jeu est supprimé, un autre garde la même image —
   * déduplication oblige, c'est la MÊME ligne. Elle doit survivre.
   */
  it('garde une image encore référencée par la carte d un autre jeu', async () => {
    const { tenantId, ownerId } = await seedTenant();
    const store = new PrismaCardImageStore([referencesDesCartesDeLoto], 'loto');

    const partagee = await inTenant(tenantId, ownerId, () => store.put({ mimeType: 'image/webp', bytes: PNG }));
    const orpheline = await inTenant(tenantId, ownerId, () => store.put({ mimeType: 'image/webp', bytes: AUTRE }));

    // Insertion directe plutot que PrismaDeckRepository : ce test vit dans le
    // noyau, et le noyau ne depend pas du module loto (sens interdit, §3).
    // deleteOrphans ne lit plus aucune table de module : c est le fournisseur
    // ci-dessus qui la lit, donc ce test reproduit la meme table a la main.
    //
    // ⚠️ `loto_Deck` n est PAS un sujet de ce test, et deleteOrphans ne la lit
    // jamais : elle n est la que pour satisfaire la cle etrangere
    // `Loto_Card.deckId`, sans quoi le createMany echouerait en violation de
    // contrainte. Aucune logique de jeu de cartes n est verifiee ici.
    await inTenant(tenantId, ownerId, async () => {
      const prisma = getTenantScopedPrisma() as unknown as LotoDeckCardPrisma;
      const deckId = newId();
      await prisma.loto_Deck.create({
        data: { id: deckId, name: 'Jeu gardé', isTemplate: false, createdBy: ownerId },
      });
      await prisma.loto_Card.createMany({
        // ⛔ L'EMPREINTE, comme le produit (`imageId: stored.contentHash` dans les
        // deux contrôleurs d'images). Cette fixture référençait `partagee.id` :
        // le test passait, et le ramassage effaçait toute image en prod (#137).
        data: [{ id: newId(), deckId, rank: 1, label: 'El gallo', imageId: partagee.contentHash }],
      });
    });

    const supprimees = await inTenant(tenantId, ownerId, () => store.deleteOrphans());

    expect(supprimees, 'seule l orpheline doit partir').toBe(1);
    expect(
      await inTenant(tenantId, ownerId, () => store.findByHash(partagee.contentHash)),
      'une image encore référencée ne doit JAMAIS être ramassée',
    ).not.toBeNull();
    expect(await inTenant(tenantId, ownerId, () => store.findByHash(orpheline.contentHash))).toBeNull();
  });

  /**
   * ⛔ CE TEST A ETE CREUX, et c est la revue de conformite du 10/11 qui l a vu.
   *
   * Il construisait le depot SANS fournisseur. Depuis l arrivee du garde de
   * registre vide, `deleteOrphans` sort alors au `return 0` AVANT le moindre
   * appel Prisma : l assertion « l image du voisin survit » devenait vraie par
   * construction, et le seul garde de cloisonnement du ramassage ne gardait
   * plus rien.
   *
   * Deux corrections, pas une : le fournisseur est rendu pour que le chemin SQL
   * soit vraiment parcouru, ET une orpheline du locataire courant est ajoutee
   * pour que le ramassage ait quelque chose a supprimer. Sans elle, un
   * `deleteMany` qui ne verrait RIEN du tout passerait encore.
   */
  it('ramasse chez soi sans toucher aux images d un autre locataire', async () => {
    const voisin = await seedTenant();
    const chezNous = await seedTenant();
    const store = new PrismaCardImageStore([referencesDesCartesDeLoto], 'loto');

    const sienne = await inTenant(voisin.tenantId, voisin.ownerId, () =>
      store.put({ mimeType: 'image/webp', bytes: PNG }),
    );
    const notre = await inTenant(chezNous.tenantId, chezNous.ownerId, () =>
      store.put({ mimeType: 'image/webp', bytes: AUTRE }),
    );

    const supprimees = await inTenant(chezNous.tenantId, chezNous.ownerId, () =>
      store.deleteOrphans(),
    );

    // Exactement UNE : la notre. Si le cloisonnement ne jouait pas, le
    // ramassage en verrait deux et ce nombre le dirait.
    expect(supprimees, 'le ramassage ne voit que les images de son locataire').toBe(1);
    expect(
      await inTenant(chezNous.tenantId, chezNous.ownerId, () => store.findByHash(notre.contentHash)),
      'notre orpheline doit bien partir, sinon ce test ne prouve rien',
    ).toBeNull();
    expect(
      await inTenant(voisin.tenantId, voisin.ownerId, () => store.findByHash(sienne.contentHash)),
      'le ramassage d un locataire ne doit rien voir chez le voisin',
    ).not.toBeNull();
  });

  it('ne supprime rien quand il n y a aucune image a ramasser', async () => {
    const { tenantId, ownerId } = await seedTenant();
    // Avec un fournisseur, donc en parcourant vraiment le chemin SQL : sans
    // lui, ce test se confondrait avec celui du registre vide.
    const store = new PrismaCardImageStore([referencesDesCartesDeLoto], 'loto');

    expect(await inTenant(tenantId, ownerId, () => store.deleteOrphans())).toBe(0);
  });
  /**
   * ⛔ LE TEST QUI COMPTE. Le ramassage ne voyait que les cartes de loto. Un
   * second module qui reference la meme table perdrait toutes ses images a la
   * premiere suppression de jeu, sans message et sans trace.
   *
   * Pas besoin du module quiz pour l ecrire : un fournisseur de references
   * ecrit a la main tient le role du second consommateur, et c est MIEUX : le
   * test ne depend d aucun module, donc il garde aussi le troisieme.
   */
  it('garde une image que seul un AUTRE consommateur reference', async () => {
    const { tenantId, ownerId } = await seedTenant();

    const gardee = await inTenant(tenantId, ownerId, () =>
      new PrismaCardImageStore([], 'loto').put({
        mimeType: 'image/png',
        bytes: new Uint8Array([9, 9, 9]),
      }));

    const voisin: ImageReferenceProvider = {
      moduleSlug: 'quiz',
      async referencedImageIds() {
        return [gardee.contentHash];
      },
    };
    const store = new PrismaCardImageStore([voisin], 'loto');

    const supprimees = await inTenant(tenantId, ownerId, () => store.deleteOrphans());

    expect(supprimees, 'aucune image a ramasser').toBe(0);
    expect(
      await inTenant(tenantId, ownerId, () => store.findByHash(gardee.contentHash)),
      "l image d un autre module ne doit pas etre ramassee").not.toBeNull();
  });

  /**
   * ⛔ LE SECOND PIEGE, et il est pire que le premier. `notIn: []` ne protege
   * RIEN : il supprime toute la table. Un hote mal cable, aucun fournisseur
   * enregistre, effacerait donc toutes les images de tous les modules, et
   * passerait pour un ramassage reussi.
   */
  it('ne supprime RIEN quand aucun consommateur n est enregistre', async () => {
    const { tenantId, ownerId } = await seedTenant();
    const image = await inTenant(tenantId, ownerId, () =>
      new PrismaCardImageStore([], 'loto').put({
        mimeType: 'image/png',
        bytes: new Uint8Array([7, 7]),
      }));

    const supprimees = await inTenant(tenantId, ownerId, () =>
      new PrismaCardImageStore([], 'loto').deleteOrphans());

    expect(supprimees, 'un registre vide est une panne de cablage, pas un vide').toBe(0);
    expect(
      await inTenant(tenantId, ownerId, () =>
        new PrismaCardImageStore([], 'loto').findByHash(image.contentHash))).not.toBeNull();
  });
  /**
   * ⛔ TOUS les consommateurs sont consultes, pas le premier.
   *
   * Ajoute apres mesure : la mutation qui remplace
   * `this.fournisseurs.map(...)` par `this.fournisseurs.slice(0, 1).map(...)`
   * laissait les deux tests ci-dessus VERTS, parce qu ils n ont qu un seul
   * fournisseur chacun. Un garde qu on n a pas vu rougir ne garde rien, donc en
   * voici un ou seul le SECOND fournisseur reference l image.
   */
  it('consulte TOUS les consommateurs, pas seulement le premier', async () => {
    const { tenantId, ownerId } = await seedTenant();

    const gardee = await inTenant(tenantId, ownerId, () =>
      new PrismaCardImageStore([], 'loto').put({
        mimeType: 'image/png',
        bytes: new Uint8Array([4, 4, 4]),
      }));

    const premierSansRien: ImageReferenceProvider = {
      moduleSlug: 'loto',
      async referencedImageIds() {
        return [];
      },
    };
    const secondQuiReference: ImageReferenceProvider = {
      moduleSlug: 'quiz',
      async referencedImageIds() {
        return [gardee.contentHash];
      },
    };
    const store = new PrismaCardImageStore([premierSansRien, secondQuiReference], 'loto');

    const supprimees = await inTenant(tenantId, ownerId, () => store.deleteOrphans());

    expect(supprimees, 'rien a ramasser : le second consommateur la reference').toBe(0);
    expect(
      await inTenant(tenantId, ownerId, () => store.findByHash(gardee.contentHash)),
      "s arreter au premier consommateur detruit les images de tous les suivants").not.toBeNull();
  });

});

/** Accès brut à la table du noyau : ce test juge ce que l'adaptateur y écrit. */
function tableDuNoyau() {
  return getTenantScopedPrisma() as unknown as {
    moduleImage: {
      findMany(args?: unknown): Promise<{ id: string; contentHash: string; moduleSlug: string }[]>;
      create(args: unknown): Promise<unknown>;
    };
    loto_CardImage: {
      create(args: unknown): Promise<unknown>;
      findMany(args?: unknown): Promise<{ id: string }[]>;
    };
  };
}

/**
 * Issue #81, étape 1 (expand) : la table du noyau sous son vrai nom reçoit
 * chaque image en DOUBLE, sous le même identifiant, avec le module qui l'a
 * téléversée (#84). La lecture reste sur l'ancienne table jusqu'à l'étape 2.
 */
describe('PrismaCardImageStore, écriture double vers la table du noyau (intégration)', () => {
  beforeAll(async () => { await ensureTestPostgres(); });
  beforeEach(async () => { await resetTestDatabase(); });

  it('écrit aussi l image dans la table du noyau, avec son module', async () => {
    const { tenantId, ownerId } = await seedTenant();
    const store = new PrismaCardImageStore([], 'quiz');

    const image = await inTenant(tenantId, ownerId, () => store.put({ mimeType: 'image/webp', bytes: PNG }));

    const lignes = await inTenant(tenantId, ownerId, () => tableDuNoyau().moduleImage.findMany());
    expect(lignes.map((l) => [l.id, l.contentHash, l.moduleSlug])).toEqual([[image.id, image.contentHash, 'quiz']]);
  });

  it('ne double pas la ligne du noyau pour un contenu déjà connu', async () => {
    const { tenantId, ownerId } = await seedTenant();
    const store = new PrismaCardImageStore([], 'loto');

    await inTenant(tenantId, ownerId, () => store.put({ mimeType: 'image/webp', bytes: PNG }));
    await inTenant(tenantId, ownerId, () => store.put({ mimeType: 'image/webp', bytes: PNG }));

    expect(await inTenant(tenantId, ownerId, () => tableDuNoyau().moduleImage.findMany())).toHaveLength(1);
  });

  /**
   * Une image écrite par l'ANCIENNE instance pendant le déploiement n'existe
   * que dans l'ancienne table. Le prochain téléversement du même contenu la
   * rattrape, sous son identifiant d'origine.
   */
  it('rattrape dans la table du noyau une image connue de la seule ancienne table', async () => {
    const { tenantId, ownerId } = await seedTenant();
    const store = new PrismaCardImageStore([], 'loto');
    const { createHash } = await import('node:crypto');
    const contentHash = createHash('sha256').update(PNG).digest('hex');
    await inTenant(tenantId, ownerId, () => tableDuNoyau().loto_CardImage.create({
      data: { id: 'ecrite-par-l-ancienne', contentHash, mimeType: 'image/webp', bytes: PNG },
    }));

    await inTenant(tenantId, ownerId, () => store.put({ mimeType: 'image/webp', bytes: PNG }));

    const lignes = await inTenant(tenantId, ownerId, () => tableDuNoyau().moduleImage.findMany());
    expect(lignes.map((l) => l.id)).toEqual(['ecrite-par-l-ancienne']);
  });

  it('ramasse aussi dans la table du noyau', async () => {
    const { tenantId, ownerId } = await seedTenant();
    const store = new PrismaCardImageStore([{ moduleSlug: 'loto', referencedImageIds: async () => [] }], 'loto');
    await inTenant(tenantId, ownerId, () => store.put({ mimeType: 'image/webp', bytes: PNG }));

    await inTenant(tenantId, ownerId, () => store.deleteOrphans());

    expect(await inTenant(tenantId, ownerId, () => tableDuNoyau().moduleImage.findMany())).toEqual([]);
  });
});

/** Une image écrite dans les deux tables, comme l'écriture double les laisse. */
async function uneImageDuModule(id: string, contentHash: string, moduleSlug: string): Promise<void> {
  const donnees = { id, contentHash, mimeType: 'image/png', bytes: PNG };
  await tableDuNoyau().loto_CardImage.create({ data: donnees });
  await tableDuNoyau().moduleImage.create({ data: { ...donnees, moduleSlug } });
}

/**
 * Issue #81, étape 2 : la lecture passe à la table du noyau. Et le ramassage
 * ne touche que les images des modules PRÉSENTS (#84, décision du 10/12) :
 * retirer un module garde ses images, une purge explicite viendra plus tard.
 * Sans cette règle, le jour où un module disparaît, ses images n'ont plus
 * personne pour les référencer et la première suppression d'un voisin les
 * efface.
 */
describe('PrismaCardImageStore, table du noyau et ramassage par module (intégration)', () => {
  beforeAll(async () => { await ensureTestPostgres(); });
  beforeEach(async () => { await resetTestDatabase(); });

  it('lit l image dans la table du noyau', async () => {
    const { tenantId, ownerId } = await seedTenant();
    await inTenant(tenantId, ownerId, () => tableDuNoyau().moduleImage.create({
      data: { id: 'seulement-au-noyau', contentHash: 'empreinte-du-noyau', mimeType: 'image/png', bytes: PNG, moduleSlug: 'quiz' },
    }));

    const lue = await new PrismaCardImageStore([], 'loto').findByHash('empreinte-du-noyau');

    expect(lue?.id).toBe('seulement-au-noyau');
  });

  it('garde, dans les deux tables, l image non referencee d un module absent', async () => {
    const { tenantId, ownerId } = await seedTenant();
    const dans = <T>(fn: () => Promise<T>) => inTenant(tenantId, ownerId, fn);
    await dans(() => uneImageDuModule('du-module-retire', 'empreinte-du-module-retire', 'retire'));
    const store = new PrismaCardImageStore([{ moduleSlug: 'loto', referencedImageIds: async () => [] }], 'loto');

    await dans(() => store.deleteOrphans());

    expect((await dans(() => tableDuNoyau().moduleImage.findMany())).map((l) => l.id)).toEqual(['du-module-retire']);
    expect((await dans(() => tableDuNoyau().loto_CardImage.findMany())).map((l) => l.id)).toEqual(['du-module-retire']);
  });

  it('ramasse, dans les deux tables, l image non referencee d un module present', async () => {
    const { tenantId, ownerId } = await seedTenant();
    const dans = <T>(fn: () => Promise<T>) => inTenant(tenantId, ownerId, fn);
    await dans(() => uneImageDuModule('du-quiz', 'empreinte-du-quiz', 'quiz'));
    await dans(() => uneImageDuModule('du-module-retire', 'empreinte-du-module-retire', 'retire'));
    const store = new PrismaCardImageStore([
      { moduleSlug: 'loto', referencedImageIds: async () => [] },
      { moduleSlug: 'quiz', referencedImageIds: async () => [] },
    ], 'loto');

    const supprimees = await dans(() => store.deleteOrphans());

    expect(supprimees).toBe(1);
    expect((await dans(() => tableDuNoyau().moduleImage.findMany())).map((l) => l.id)).toEqual(['du-module-retire']);
    expect((await dans(() => tableDuNoyau().loto_CardImage.findMany())).map((l) => l.id)).toEqual(['du-module-retire']);
  });
});
