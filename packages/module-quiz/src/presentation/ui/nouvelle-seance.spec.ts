import { describe, expect, it } from 'vitest';
import { lireNouvelleSeance, PARTICIPANTS_MAX } from './nouvelle-seance.js';

/**
 * Le formulaire de creation de seance, lu hors du JSX. Il refuse ce que la
 * route refuserait, AVANT l'envoi : un 400 devant la classe ne dit pas a Elda
 * quel champ corriger.
 */
describe('lireNouvelleSeance', () => {
  it('lit un defi complet', () => {
    expect(lireNouvelleSeance('b1', { mode: 'defi', maxParticipants: '30', defaultTimeLimit: '20' })).toEqual({
      ok: true,
      corps: { deckId: 'b1', mode: 'defi', maxParticipants: 30, defaultTimeLimit: 20 },
    });
  });

  /**
   * ⛔ D6 : le controle n'a pas de minuteur. Envoyer le delai saisi avant de
   * changer de mode laisserait croire qu'il compte.
   */
  it('n envoie aucun delai en mode controle, quoi qu il reste dans le champ', () => {
    expect(lireNouvelleSeance('b1', { mode: 'controle', maxParticipants: '30', defaultTimeLimit: '20' })).toEqual({
      ok: true,
      corps: { deckId: 'b1', mode: 'controle', maxParticipants: 30, defaultTimeLimit: null },
    });
    expect(lireNouvelleSeance('b1', { mode: 'controle', maxParticipants: '30', defaultTimeLimit: '' })).toMatchObject({
      ok: true,
    });
  });

  /** La meme regle que `createSessionSchema` : un defi demande un delai par defaut. */
  it('exige un delai pour un defi', () => {
    expect(lireNouvelleSeance('b1', { mode: 'defi', maxParticipants: '30', defaultTimeLimit: '' })).toEqual({
      ok: false,
      cle: 'errorTimeLimitRequired',
    });
  });

  it('borne le delai d un defi a celles de la spec', () => {
    expect(lireNouvelleSeance('b1', { mode: 'defi', maxParticipants: '30', defaultTimeLimit: '2' })).toEqual({
      ok: false,
      cle: 'errorTimeLimitRange',
    });
    expect(lireNouvelleSeance('b1', { mode: 'defi', maxParticipants: '30', defaultTimeLimit: '121' })).toEqual({
      ok: false,
      cle: 'errorTimeLimitRange',
    });
    expect(lireNouvelleSeance('b1', { mode: 'defi', maxParticipants: '30', defaultTimeLimit: '3' })).toMatchObject({
      ok: true,
    });
    expect(lireNouvelleSeance('b1', { mode: 'defi', maxParticipants: '30', defaultTimeLimit: '120' })).toMatchObject({
      ok: true,
    });
  });

  /** Le plafond de la CHECK `Quiz_Session_maxParticipants_check`, emprunte au loto (#82). */
  it('borne le nombre de participants', () => {
    expect(PARTICIPANTS_MAX).toBe(60);
    for (const refuse of ['0', '61', '']) {
      expect(lireNouvelleSeance('b1', { mode: 'controle', maxParticipants: refuse, defaultTimeLimit: '' })).toEqual({
        ok: false,
        cle: 'errorMaxParticipants',
      });
    }
  });

  /** `Number('2.5')` vaut 2.5 et `Number(' ')` vaut 0 : la route refuserait les deux. */
  it('refuse un nombre qui n est pas un entier', () => {
    expect(lireNouvelleSeance('b1', { mode: 'controle', maxParticipants: '2.5', defaultTimeLimit: '' })).toEqual({
      ok: false,
      cle: 'errorMaxParticipants',
    });
    expect(lireNouvelleSeance('b1', { mode: 'defi', maxParticipants: '30', defaultTimeLimit: '1e1' })).toEqual({
      ok: false,
      cle: 'errorTimeLimitRange',
    });
  });
});

describe('lireNouvelleSeance, séance liée à une classe', () => {
  const saisie = { mode: 'controle', maxParticipants: '', defaultTimeLimit: '' } as const;

  /** Spec L5 : un élève, un participant ; le plafond est celui d'une classe, pas un choix. */
  it('envoie la classe choisie, au plafond d une classe, sans lire le nombre de participants', () => {
    expect(lireNouvelleSeance('bank-1', { ...saisie, rosterId: 'roster-1' })).toEqual({
      ok: true,
      corps: { deckId: 'bank-1', mode: 'controle', maxParticipants: PARTICIPANTS_MAX, defaultTimeLimit: null, rosterId: 'roster-1' },
    });
  });

  it('n envoie aucune classe quand on n en choisit pas', () => {
    const lecture = lireNouvelleSeance('bank-1', { ...saisie, maxParticipants: '30', rosterId: '' });
    expect(lecture.ok && 'rosterId' in lecture.corps).toBe(false);
  });
});

/** Spec of step 2, E2, E3 and E5: the form of an evaluation, read before anything leaves. */
describe('lireNouvelleSeance, evaluation', () => {
  const evaluation = { mode: 'evaluation' as const, maxParticipants: '', defaultTimeLimit: '', rosterId: 'roster-1' };

  it('reads a global limit in minutes, with going back, under the cap of a class', () => {
    expect(lireNouvelleSeance('b1', { ...evaluation, evaluationTiming: 'global', globalMinutes: '45', allowGoBack: true })).toEqual({
      ok: true,
      corps: {
        deckId: 'b1', mode: 'evaluation', maxParticipants: 60, defaultTimeLimit: null, rosterId: 'roster-1',
        evaluationTiming: 'global', globalTimeLimit: 2_700, allowGoBack: true,
      },
    });
  });

  it('reads a per-question default in seconds, and never sends going back with it', () => {
    expect(lireNouvelleSeance('b1', { ...evaluation, evaluationTiming: 'per_question', defaultTimeLimit: '20', allowGoBack: true }))
      .toEqual({
        ok: true,
        corps: {
          deckId: 'b1', mode: 'evaluation', maxParticipants: 60, defaultTimeLimit: 20, rosterId: 'roster-1',
          evaluationTiming: 'per_question', globalTimeLimit: null, allowGoBack: false,
        },
      });
  });

  it('reads an evaluation without a time limit', () => {
    expect(lireNouvelleSeance('b1', { ...evaluation, evaluationTiming: 'none', allowGoBack: false })).toMatchObject({
      ok: true,
      corps: { evaluationTiming: 'none', globalTimeLimit: null, defaultTimeLimit: null, allowGoBack: false },
    });
  });

  it('refuses an evaluation without a class, and limits out of their bounds', () => {
    expect(lireNouvelleSeance('b1', { ...evaluation, rosterId: '', evaluationTiming: 'none' }))
      .toEqual({ ok: false, cle: 'errorEvaluationNeedsRoster' });
    for (const minutes of ['0', '241', '', '1.5']) {
      expect(lireNouvelleSeance('b1', { ...evaluation, evaluationTiming: 'global', globalMinutes: minutes }))
        .toEqual({ ok: false, cle: 'errorGlobalTimeLimitRange' });
    }
    for (const seconds of ['4', '1801']) {
      expect(lireNouvelleSeance('b1', { ...evaluation, evaluationTiming: 'per_question', defaultTimeLimit: seconds }))
        .toEqual({ ok: false, cle: 'errorEvaluationTimeLimitRange' });
    }
    expect(lireNouvelleSeance('b1', { ...evaluation, evaluationTiming: 'per_question', defaultTimeLimit: '' }))
      .toEqual({ ok: false, cle: 'errorTimeLimitRequired' });
  });
});
