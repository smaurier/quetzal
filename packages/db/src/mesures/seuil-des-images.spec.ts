import { describe, it, expect } from 'vitest';
import { SEUIL_BASE, SEUIL_IMAGES, verdictDuSeuil } from './seuil-des-images.js';

const SOUS_LES_SEUILS = { octetsDesImages: 10_000_000, octetsDeLaBase: 60_000_000, locatairesAvecImages: 1 };

describe('verdictDuSeuil', () => {
  it('ne sonne pas sous les trois seuils', () => {
    expect(verdictDuSeuil(SOUS_LES_SEUILS)).toEqual({ sonne: false, raisons: [] });
  });

  it('sonne quand les images atteignent la moitie du plafond', () => {
    const verdict = verdictDuSeuil({ ...SOUS_LES_SEUILS, octetsDesImages: SEUIL_IMAGES, octetsDeLaBase: SEUIL_IMAGES });
    expect(verdict.raisons).toEqual(['images >= moitié du plafond Neon']);
  });

  it('sonne quand la base atteint les trois quarts du plafond, images ou non', () => {
    const verdict = verdictDuSeuil({ ...SOUS_LES_SEUILS, octetsDeLaBase: SEUIL_BASE });
    expect(verdict.raisons).toEqual(['base >= trois quarts du plafond Neon']);
  });

  it('sonne au second locataire avec des images', () => {
    const verdict = verdictDuSeuil({ ...SOUS_LES_SEUILS, locatairesAvecImages: 2 });
    expect(verdict).toEqual({ sonne: true, raisons: ['second locataire avec des images'] });
  });

  it('ne sonne pas juste sous les seuils', () => {
    const verdict = verdictDuSeuil({ octetsDesImages: SEUIL_IMAGES - 1, octetsDeLaBase: SEUIL_BASE - 1, locatairesAvecImages: 1 });
    expect(verdict.sonne).toBe(false);
  });
});
