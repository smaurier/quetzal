import { describe, it, expect } from 'vitest';
import { Test } from '@nestjs/testing';
import { IMAGE_MODULE_SLUG } from '@quetzal/core/images';
import { QuizModule } from './quiz.module.js';
import { manifest } from './manifest.js';
import { QuizImageReferences } from './infrastructure/quiz-image-references.js';

/**
 * #81/#84 : chaque image retient le module qui l'a téléversée, et le ramassage
 * par module s'y fiera. Une chaîne recopiée de travers (le nom d'un autre
 * module) passerait tous les autres tests : les deux modules téléversent par
 * le même magasin. Le seul juste est le slug du manifeste.
 */
describe('QuizModule, images', () => {
  it('nomme ses images du slug de son manifeste', async () => {
    const moduleRef = await Test.createTestingModule({ imports: [QuizModule] }).compile();

    expect(moduleRef.get(IMAGE_MODULE_SLUG, { strict: false })).toBe(manifest.slug);
  });

  /** #84 : le ramassage ne touche que les images des modules dont un fournisseur est là. */
  it('signe ses references d images du meme slug', () => {
    expect(new QuizImageReferences().moduleSlug).toBe(manifest.slug);
  });
});
