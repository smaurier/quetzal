import { describe, expect, it } from 'vitest';
import { lireRapport } from './rapport.js';

/**
 * Le retour de seance arrive du reseau : il est lu, pas suppose (CLAUDE.md
 * §8, pas de `as` sans garde). Et il porte une colonne que la route ne calcule
 * pas : les absences par question.
 */
function corps(partiel: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    sessionId: 's1',
    mode: 'defi',
    questionCount: 3,
    participantCount: 5,
    questions: [
      {
        sessionQuestionId: 'q1',
        rank: 1,
        prompt: 'Capitale du Mexique ?',
        answerCount: 3,
        correctCount: 2,
        answers: [{ participantId: 'p1', authorGuestId: 'g1', isCorrect: true, elapsedMs: 900, points: 1200 }],
      },
    ],
    classement: [
      { participantId: 'p1', label: 'Ana', score: 1200, correctCount: 1, wrongCount: 0, missingCount: 0 },
    ],
    ...partiel,
  };
}

describe('lireRapport', () => {
  it('lit les questions jouees et le classement', () => {
    const rapport = lireRapport(corps());
    expect(rapport?.participantCount).toBe(5);
    expect(rapport?.classement).toEqual([
      { participantId: 'p1', label: 'Ana', score: 1200, correctCount: 1, wrongCount: 0, missingCount: 0 },
    ]);
  });

  /**
   * ⛔ Une absence n'est pas une erreur : cinq participants, trois reponses
   * dont deux justes, c'est UNE fausse et DEUX absences. Les nombres different
   * expres : egaux, une absence calculee comme « reponses moins justes »
   * passerait.
   */
  it('compte les participants sans reponse a chaque question', () => {
    expect(lireRapport(corps())?.questions).toEqual([
      { sessionQuestionId: 'q1', rank: 1, prompt: 'Capitale du Mexique ?', answerCount: 3, correctCount: 2, missingCount: 2 },
    ]);
  });

  /** Defensif : quoi qu'il arrive aux comptes, une absence negative n'a aucun sens a l'ecran. */
  it('ne compte jamais d absence negative', () => {
    const rapport = lireRapport(
      corps({
        participantCount: 2,
        questions: [{ sessionQuestionId: 'q1', rank: 1, prompt: 'p', answerCount: 3, correctCount: 3, answers: [] }],
      }));
    expect(rapport?.questions[0]?.missingCount).toBe(0);
  });

  /**
   * Le detail de chaque reponse (identifiant d'invite, temps) n'a rien a faire
   * a l'ecran : il n'est pas garde.
   */
  it('ne garde pas le detail des reponses', () => {
    expect(lireRapport(corps())?.questions[0]).not.toHaveProperty('answers');
  });

  it('rend null pour un corps illisible', () => {
    expect(lireRapport(null)).toBeNull();
    expect(lireRapport({ error: 'session_not_found' })).toBeNull();
    expect(lireRapport(corps({ classement: 'x' }))).toBeNull();
  });
});
