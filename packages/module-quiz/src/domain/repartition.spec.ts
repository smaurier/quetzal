import { describe, expect, it } from 'vitest';
import { placerArrivant, type Charge } from './repartition.js';

function charges(...membres: number[]): Charge[] {
  return membres.map((memberCount, i) => ({ id: `p${String(i + 1)}`, participantIndex: i + 1, memberCount }));
}

/**
 * Issue #83, spec D4 : « solo est un plafond assez haut pour que chacun soit
 * seul ; equipes est un plafond bas, et le serveur repartit les arrivants
 * au-dela ». Avant, le 7e eleve d'une seance a 6 participants etait REFUSE
 * (SessionFullError) : le mode « equipes » etait un plafond deguise.
 */
describe('placerArrivant', () => {
  it('donne sa propre place a chaque arrivant tant qu il en reste', () => {
    expect(placerArrivant(charges(), 6)).toEqual({ kind: 'nouveau' });
    expect(placerArrivant(charges(1, 1, 1, 1, 1), 6)).toEqual({ kind: 'nouveau' });
  });

  it('au plafond, fait rejoindre le participant le moins rempli', () => {
    expect(placerArrivant(charges(2, 1, 2), 3)).toEqual({ kind: 'existant', participantId: 'p2' });
  });

  /** Deterministe : a charge egale, le premier arrive, jamais l'ordre de lecture. */
  it('a charge egale, choisit le plus petit numero', () => {
    const melanges = [...charges(1, 1, 1)].reverse();
    expect(placerArrivant(melanges, 3)).toEqual({ kind: 'existant', participantId: 'p1' });
  });

  /** Un plafond deja depasse (plafond baisse ? donnees anciennes) repartit aussi, sans creer de place. */
  it('repartit aussi au-dela du plafond', () => {
    expect(placerArrivant(charges(1, 1, 1, 1), 2)).toEqual({ kind: 'existant', participantId: 'p1' });
  });
});
