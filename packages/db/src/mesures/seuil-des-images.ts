/**
 * Issue #28, décision du 10/12 : le stockage objet servi par CDN attendra un
 * SEUIL mesuré, plus « le jour où un deuxième module a besoin d'images » (ce
 * jour-là est passé : le quiz en porte, et la table est remontée au noyau,
 * #81). Les seuils suivent l'offre gratuite de Neon, relue le 10/12/2026 :
 * 1 Go de stockage par projet, au-delà duquel les écritures échouent.
 */
export const MEGA_OCTET = 1024 * 1024;
export const PLAFOND_NEON_GRATUIT = 1024 * MEGA_OCTET;

/** La moitié du plafond occupée par les seules images. */
export const SEUIL_IMAGES = PLAFOND_NEON_GRATUIT / 2;
/** Les trois quarts du plafond occupés par la base entière, images ou non. */
export const SEUIL_BASE = (PLAFOND_NEON_GRATUIT * 3) / 4;
/** Un second locataire avec des images : la croissance ne dépend plus d'Elda seule. */
export const SEUIL_LOCATAIRES = 2;

export interface MesureDesImages {
  readonly octetsDesImages: number;
  readonly octetsDeLaBase: number;
  readonly locatairesAvecImages: number;
}

export interface Verdict {
  readonly sonne: boolean;
  readonly raisons: readonly string[];
}

export function verdictDuSeuil(mesure: MesureDesImages): Verdict {
  const raisons = [
    mesure.octetsDesImages >= SEUIL_IMAGES ? 'images >= moitié du plafond Neon' : null,
    mesure.octetsDeLaBase >= SEUIL_BASE ? 'base >= trois quarts du plafond Neon' : null,
    mesure.locatairesAvecImages >= SEUIL_LOCATAIRES ? 'second locataire avec des images' : null,
  ].filter((raison): raison is string => raison !== null);
  return { sonne: raisons.length > 0, raisons };
}
