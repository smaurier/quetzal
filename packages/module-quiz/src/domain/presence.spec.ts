import { describe, expect, it } from 'vitest';
import { etaitLa } from './presence.js';

const T0 = 1_700_000_000_000;
const question = { openedAt: new Date(T0), closedAt: new Date(T0 + 20_000) };

/**
 * Issue #124, decision de Sylvain du 10/12 : les questions jouees avant
 * l'arrivee d'un eleve ne comptent pas pour lui, ni justes, ni fausses, ni
 * sans reponse. Le compter absent donnait a Elda un diagnostic faux.
 */
describe('etaitLa', () => {
  it('compte un eleve arrive avant l ouverture de la question', () => {
    expect(etaitLa(new Date(T0 - 60_000), question)).toBe(true);
  });

  /** Entre pendant la question, il pouvait encore y repondre. */
  it('compte un eleve arrive pendant la question', () => {
    expect(etaitLa(new Date(T0 + 5_000), question)).toBe(true);
  });

  it('ne compte pas un eleve arrive apres la fermeture de la question', () => {
    expect(etaitLa(new Date(T0 + 30_000), question)).toBe(false);
  });

  /** Une seance interrompue laisse une question ouverte : tout present a pu y repondre. */
  it('compte tout eleve pour une question jamais fermee', () => {
    const jamaisFermee = { openedAt: new Date(T0), closedAt: null };
    expect(etaitLa(new Date(T0 + 30_000), jamaisFermee)).toBe(true);
  });
});
