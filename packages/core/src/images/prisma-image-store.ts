import { createHash } from 'node:crypto';
import { Inject, Injectable, Optional } from '@nestjs/common';
import { newId, Prisma, rootPrisma } from '@quetzal/db';
import { getTenantScopedPrisma } from '../tenant/scoped-prisma.js';
import type { CardImageStore, ImageReferenceProvider, StoredImage } from './image-store.js';

interface ImageRow {
  id: string;
  contentHash: string;
  mimeType: string;
  bytes: Uint8Array;
}

interface TableDImages {
  findFirst(args: { where: Record<string, unknown> }): Promise<ImageRow | null>;
  create(args: { data: Record<string, unknown> }): Promise<ImageRow>;
  deleteMany(args: { where: Record<string, unknown> }): Promise<{ count: number }>;
  findMany(args: { select: { contentHash: true } }): Promise<{ contentHash: string }[]>;
}

interface LotoPrisma {
  loto_CardImage: TableDImages;
  /** #81 : la table du noyau sous son vrai nom, écrite en double à l'étape 1. */
  moduleImage: TableDImages;
}

/**
 * Jeton du tableau de fournisseurs. Nest n a pas de `multi: true` : chaque
 * module fournit SA classe, et l hote assemble le tableau par fabrique,
 * cf. `apps/api/src/app.module.ts`.
 */
export const IMAGE_REFERENCE_PROVIDERS = 'ImageReferenceProviders';

/**
 * #81/#84 : le module qui téléverse. Chaque module le fournit à côté de son
 * magasin (`useValue: 'loto'`), et l'image le retient : le ramassage ne
 * touchera que les images des modules présents.
 */
export const IMAGE_MODULE_SLUG = 'ImageModuleSlug';

/** Prisma : violation d'une contrainte d'unicité. */
const UNICITE_VIOLEE = 'P2002';

/**
 * `Loto_CardImage` a une clé composite `@@id([id, tenantId])` : voir
 * `prisma-deck.repository.ts` pour la raison de s en tenir à `findFirst`/
 * `create` plutôt qu à `findUnique`.
 */
@Injectable()
export class PrismaCardImageStore implements CardImageStore {
  constructor(
    @Optional()
    @Inject(IMAGE_REFERENCE_PROVIDERS)
    private readonly fournisseurs: readonly ImageReferenceProvider[] = [],
    @Inject(IMAGE_MODULE_SLUG)
    private readonly moduleSlug: string) {}

  private get prisma(): LotoPrisma {
    return getTenantScopedPrisma() as unknown as LotoPrisma;
  }

  async put(input: { mimeType: string; bytes: Uint8Array }): Promise<StoredImage> {
    const contentHash = createHash('sha256').update(input.bytes).digest('hex');
    const existing = await this.prisma.loto_CardImage.findFirst({ where: { contentHash } });
    const stored = existing ?? (await this.prisma.loto_CardImage.create({
      data: { id: newId(), contentHash, mimeType: input.mimeType, bytes: input.bytes },
    }));
    await this.ecrireDansLaTableDuNoyau(stored);
    return stored;
  }

  /**
   * #81, étape 1 : écriture DOUBLE. La table du noyau reçoit chaque image,
   * même déjà connue de l'ancienne (une image téléversée avant la recopie, ou
   * par l'ancienne instance pendant le déploiement), sous le MÊME identifiant.
   * Une écriture concurrente du même contenu viole l'unicité : l'image est là,
   * c'est le résultat voulu.
   */
  private async ecrireDansLaTableDuNoyau(image: ImageRow): Promise<void> {
    if ((await this.prisma.moduleImage.findFirst({ where: { contentHash: image.contentHash } })) !== null) return;
    try {
      await this.prisma.moduleImage.create({
        data: {
          id: image.id,
          contentHash: image.contentHash,
          mimeType: image.mimeType,
          bytes: image.bytes,
          moduleSlug: this.moduleSlug,
        },
      });
    } catch (err) {
      if (!(err instanceof Prisma.PrismaClientKnownRequestError) || err.code !== UNICITE_VIOLEE) throw err;
    }
  }

  /**
   * ⛔ Hors locataire, exprès (#127). Une balise `<img>` n'envoie jamais de
   * jeton : la lecture cloisonnée levait `TenantContextMissingError`, et aucune
   * image ne s'affichait dans un navigateur. L'empreinte SHA-256 suffit à
   * protéger : la connaître suppose d'avoir déjà le contenu, ou de l'avoir lue
   * dans les données du locataire. L'écriture et le ramassage, eux, restent
   * cloisonnés.
   */
  async findByHash(contentHash: string): Promise<StoredImage | null> {
    const racine = rootPrisma as unknown as LotoPrisma;
    return racine.moduleImage.findFirst({ where: { contentHash } });
  }

  /**
   * ⛔ Un ramassage, et non une suppression en cascade : la deduplication par
   * empreinte fait qu une meme image sert plusieurs lignes, dans plusieurs
   * modules. Supprimer « les images du jeu » detruirait celle d un voisin.
   *
   * ⛔ Et un registre VIDE n est pas « rien ne reference » : c est un cablage
   * manquant. `notIn: []` supprimerait toute la table et rendrait un nombre
   * flatteur. On refuse donc de ramasser plutot que de tout detruire.
   *
   * Pas de `$queryRaw` ici : §9 l interdit dans un module, et le helper
   * cloisonne refuse une requete sans clause `tenantId`, ce qu une
   * anti-jointure n a pas naturellement. L extension de cloisonnement fait ce
   * travail sur l appel ci-dessous, ce qui garde le locataire sans l ecrire a
   * la main.
   *
   * Le volume vise est une classe : quelques dizaines d images par locataire.
   * Remonter les ids en memoire est proportionne, et c est la meme hypothese
   * que celle qui fait vivre les octets en base (decision D6, issue #28).
   */
  async deleteOrphans(): Promise<number> {
    if (this.fournisseurs.length === 0) return 0;

    const listes = await Promise.all(
      this.fournisseurs.map((fournisseur) => fournisseur.referencedImageIds()));
    const referencees = [...new Set(listes.flat())];

    // ⛔ Par EMPREINTE (#137) : c'est ce que les modules référencent
    // (`imageId: stored.contentHash`). Comparer l'identifiant de ligne rendait
    // TOUTE image orpheline : supprimer un jeu effaçait toutes celles du
    // locataire.
    // #84 : seulement les images des modules PRÉSENTS. Celles d'un module
    // retiré n'ont plus personne pour les référencer : les ramasser, ce serait
    // les effacer à la première suppression faite par un voisin.
    const presents = [...new Set(this.fournisseurs.map((fournisseur) => fournisseur.moduleSlug))];
    const { count } = await this.prisma.moduleImage.deleteMany({
      where: { moduleSlug: { in: presents }, contentHash: { notIn: referencees } },
    });

    // #81, tant que l'ancienne table vit : elle suit ce que le noyau garde.
    const restantes = await this.prisma.moduleImage.findMany({ select: { contentHash: true } });
    await this.prisma.loto_CardImage.deleteMany({
      where: { contentHash: { notIn: [...referencees, ...restantes.map((image) => image.contentHash)] } },
    });
    return count;
  }
}
