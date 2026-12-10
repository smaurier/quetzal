import { Injectable } from '@nestjs/common';
import { getTenantScopedPrisma } from '@quetzal/core';
import type { ImageReferenceProvider } from '@quetzal/core/images';

/**
 * ⛔ LES DEUX PORTEURS, et pas seulement la question : une proposition porte
 * aussi une image (c'est ce qui fait de « mot ↔ image » une configuration et
 * non un type de question). En oublier un ferait ramasser des images vivantes.
 */
@Injectable()
export class QuizImageReferences implements ImageReferenceProvider {
  readonly moduleSlug = 'quiz';

  async referencedImageIds(): Promise<readonly string[]> {
    const prisma = getTenantScopedPrisma() as unknown as {
      quiz_Question: { findMany(args: unknown): Promise<{ imageId: string | null }[]> };
      quiz_Option: { findMany(args: unknown): Promise<{ imageId: string | null }[]> };
      quiz_SessionQuestion: { findMany(args: unknown): Promise<{ imageId: string | null; options: unknown }[]> };
    };

    const [questions, options, figees] = await Promise.all([
      prisma.quiz_Question.findMany({
        where: { imageId: { not: null } },
        select: { imageId: true },
      }),
      prisma.quiz_Option.findMany({
        where: { imageId: { not: null } },
        select: { imageId: true },
      }),
      // ⛔ Les questions FIGÉES des séances (D10) : la séance survit à sa
      // banque (6b), et seules elles portent alors l'image. Leurs propositions
      // vivent dans une colonne JSON.
      prisma.quiz_SessionQuestion.findMany({ select: { imageId: true, options: true } }),
    ]);

    return [
      ...new Set(
        [
          ...questions.map((ligne) => ligne.imageId),
          ...options.map((ligne) => ligne.imageId),
          ...figees.flatMap((figee) => [figee.imageId, ...imagesDesPropositions(figee.options)]),
        ].filter((id): id is string => id !== null)),
    ];
  }
}

/** Lu sans `as` : la colonne est un JSON, sa forme n'est pas garantie par le typeur. */
function imagesDesPropositions(options: unknown): (string | null)[] {
  if (!Array.isArray(options)) return [];
  return options.map((option: unknown) =>
    typeof option === 'object' && option !== null && 'imageId' in option && typeof option.imageId === 'string'
      ? option.imageId
      : null);
}
