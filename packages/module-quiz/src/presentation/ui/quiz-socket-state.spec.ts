import { describe, expect, it } from 'vitest';
import {
  ETAT_INITIAL,
  echeanceLocale,
  reduireQuiz,
  type EtatQuiz,
  type QuestionVue,
  type SessionVue,
} from './quiz-socket-state.js';

/**
 * L'etat d'un ecran de seance, recalcule a chaque evenement de la salle. Pur,
 * donc prouvable sans navigateur : le depot n'a ni jsdom ni testing-library,
 * et sa convention est d'extraire le calcul pour que le JSX ne soit que du
 * cablage (cf. `propositions.ts`).
 */

function session(partiel: Partial<SessionVue> = {}): SessionVue {
  return {
    id: 's1',
    status: 'en-cours',
    mode: 'defi',
    joinCode: 'ABC123',
    questionCount: 3,
    participants: [],
    roster: null,
    ...partiel,
  };
}

function question(partiel: Partial<QuestionVue> = {}): QuestionVue {
  return {
    sessionQuestionId: 'q1',
    rank: 1,
    prompt: '¿Cómo se dice « chat » ?',
    imageId: null,
    imageAlt: null,
    answerMode: 'choix',
    timeLimitResolved: 20,
    deadlineAt: new Date(120_000).toISOString(),
    options: [],
    ...partiel,
  };
}

function apres(...evenements: Parameters<typeof reduireQuiz>[1][]): EtatQuiz {
  return evenements.reduce(reduireQuiz, ETAT_INITIAL);
}

describe('echeanceLocale', () => {
  it('ne donne aucune echeance sans temps restant, en mode controle', () => {
    expect(echeanceLocale(1_000, null)).toBeNull();
  });

  it('place le zero a la reception plus le temps restant', () => {
    expect(echeanceLocale(100_000, 18_000)).toBe(118_000);
  });
});

/**
 * ⛔ D8 : c'est CE navigateur qui ferme la question a zero. `deadlineAt` est
 * un instant de l'horloge du SERVEUR : le comparer a `Date.now()` fermerait
 * trop tot un navigateur dont l'horloge avance, pour toute la classe. Le zero
 * ne se calcule donc QUE depuis des durees : le delai a l'ouverture, le temps
 * restant mesure par le serveur a une reprise.
 */
describe('reduireQuiz, echeance du decompte', () => {
  it('a l ouverture, compte le delai depuis la reception, quel que soit deadlineAt', () => {
    const etat = apres({
      type: 'question-opened',
      payload: question({ timeLimitResolved: 20, deadlineAt: new Date(5_000).toISOString() }),
      recuA: 100_000,
    });

    expect(etat.question?.echeanceMs).toBe(120_000);
  });

  it('a une reprise, une horloge en avance de vingt secondes ne change pas l echeance', () => {
    const recuA = 100_000;
    const vueParUneHorlogeEnAvance = question({ deadlineAt: new Date(recuA - 2_000).toISOString() });

    const etat = apres({
      type: 'state',
      payload: { session: session(), participantId: null, question: vueParUneHorlogeEnAvance, restantMs: 18_000 },
      recuA,
    });

    expect(etat.question?.echeanceMs).toBe(118_000);
  });

  it('n a aucune echeance en mode controle', () => {
    const etat = apres({
      type: 'question-opened',
      payload: question({ timeLimitResolved: null, deadlineAt: null }),
      recuA: 100_000,
    });

    expect(etat.question?.echeanceMs).toBeNull();
  });
});

describe('reduireQuiz', () => {
  it('prend l etat complet envoye a chaque connexion', () => {
    const etat = apres({
      type: 'state',
      payload: { session: session(), participantId: null, question: question(), restantMs: 20_000 },
      recuA: 100_000,
    });

    expect(etat.session?.joinCode).toBe('ABC123');
    expect(etat.question?.sessionQuestionId).toBe('q1');
    expect(etat.question?.echeanceMs).toBe(120_000);
  });

  it('remplace la seance a chaque session-changed, sans toucher la question ouverte', () => {
    const etat = apres(
      { type: 'state', payload: { session: session(), participantId: null, question: question(), restantMs: 20_000 }, recuA: 100_000 },
      { type: 'session-changed', payload: session({ participants: [{ id: 'p1', participantIndex: 1, name: null, score: 1200, memberNames: ['Ana'] }] }) });

    expect(etat.session?.participants[0]?.score).toBe(1200);
    expect(etat.question?.sessionQuestionId).toBe('q1');
  });

  it('accepte une seance avant l etat complet', () => {
    expect(apres({ type: 'session-changed', payload: session() }).session?.id).toBe('s1');
  });

  it('ouvre une question, et efface la correction et la reponse de la precedente', () => {
    const etat = apres(
      { type: 'state', payload: { session: session(), participantId: 'p1', question: question(), restantMs: 20_000 }, recuA: 0 },
      { type: 'answer-result', payload: { isCorrect: true, points: 1100, dansLaGrace: false } },
      { type: 'question-closed', payload: { sessionQuestionId: 'q1', answerCount: 2, correctCount: 1 } },
      { type: 'question-opened', payload: question({ sessionQuestionId: 'q2', rank: 2 }), recuA: 200_000 });

    expect(etat.question?.sessionQuestionId).toBe('q2');
    expect(etat.question?.echeanceMs).toBe(220_000);
    expect(etat.closed).toBeNull();
    expect(etat.result).toBeNull();
  });

  it('ferme la question ouverte et garde son rang avec les comptes', () => {
    const etat = apres(
      { type: 'question-opened', payload: question({ sessionQuestionId: 'q2', rank: 2 }), recuA: 0 },
      { type: 'question-closed', payload: { sessionQuestionId: 'q2', answerCount: 3, correctCount: 2 } });

    expect(etat.question).toBeNull();
    expect(etat.closed).toEqual({ sessionQuestionId: 'q2', rank: 2, answerCount: 3, correctCount: 2 });
  });

  /**
   * ⛔ Une reponse de grace fait rediffuser `question-closed` de N jusqu'a
   * 500 ms apres la fermeture. Si l'animatrice a deja ouvert N+1, cette
   * rediffusion ne doit pas fermer N+1 a l'ecran.
   */
  it('ignore la fermeture tardive d une question qui n est plus la courante', () => {
    const etat = apres(
      { type: 'question-opened', payload: question({ sessionQuestionId: 'q1', rank: 1 }), recuA: 0 },
      { type: 'question-closed', payload: { sessionQuestionId: 'q1', answerCount: 1, correctCount: 1 } },
      { type: 'question-opened', payload: question({ sessionQuestionId: 'q2', rank: 2 }), recuA: 0 },
      { type: 'question-closed', payload: { sessionQuestionId: 'q1', answerCount: 2, correctCount: 1 } });

    expect(etat.question?.sessionQuestionId).toBe('q2');
    expect(etat.closed).toBeNull();
  });

  it('met a jour les comptes quand une reponse de grace rediffuse la fermeture', () => {
    const etat = apres(
      { type: 'question-opened', payload: question({ sessionQuestionId: 'q1', rank: 1 }), recuA: 0 },
      { type: 'question-closed', payload: { sessionQuestionId: 'q1', answerCount: 1, correctCount: 1 } },
      { type: 'question-closed', payload: { sessionQuestionId: 'q1', answerCount: 2, correctCount: 2 } });

    expect(etat.closed).toEqual({ sessionQuestionId: 'q1', rank: 1, answerCount: 2, correctCount: 2 });
  });

  /** `session-finished` ne porte que le podium : aucun `session-changed` ne le suit. */
  it('termine la seance a la reception du podium', () => {
    const etat = apres(
      { type: 'state', payload: { session: session(), participantId: null, question: question(), restantMs: 20_000 }, recuA: 0 },
      { type: 'session-finished', payload: { questionCount: 3, classement: [{ participantId: 'p1', label: 'Ana', score: 2100 }] } });

    expect(etat.session?.status).toBe('terminee');
    expect(etat.question).toBeNull();
    expect(etat.finished?.classement[0]?.label).toBe('Ana');
  });

  it('garde le resultat et le refus d une reponse', () => {
    expect(apres({ type: 'answer-result', payload: { isCorrect: false, points: 0, dansLaGrace: false } }).result?.isCorrect).toBe(false);
    expect(apres({ type: 'answer-refused', payload: { reason: 'AnswerTooLateError' } }).refusal).toBe('AnswerTooLateError');
  });

  it('garde la raison d un refus d entree', () => {
    expect(apres({ type: 'join-failed', payload: { reason: 'SessionNotFoundError' } }).error).toBe('SessionNotFoundError');
  });
});

/**
 * Relecture du 10/12 : `question-opened` se perd si le wifi coupe pendant
 * que l'animatrice passe a la suite. La reconnexion apporte alors N+1 par
 * `state`, et le « Juste » de N restait affiche sur N+1, avant toute reponse.
 */
describe('reduireQuiz, reconnexion et renvoi', () => {
  it('efface le resultat et le refus quand la reconnexion apporte une autre question', () => {
    const etat = apres(
      { type: 'question-opened', payload: question({ sessionQuestionId: 'q1', rank: 1 }), recuA: 0 },
      { type: 'answer-result', payload: { isCorrect: true, points: 1100, dansLaGrace: false } },
      { type: 'answer-refused', payload: { reason: 'AlreadyAnsweredError' } },
      {
        type: 'state',
        payload: { session: session(), participantId: 'p1', question: question({ sessionQuestionId: 'q2', rank: 2 }), restantMs: 10_000 },
        recuA: 0,
      });

    expect(etat.result).toBeNull();
    expect(etat.refusal).toBeNull();
  });

  /** Entre deux questions, rien ne dit que la derniere fermee est encore celle du resultat. */
  it('efface le resultat quand la reconnexion arrive sans question ouverte', () => {
    const etat = apres(
      { type: 'question-opened', payload: question({ sessionQuestionId: 'q1', rank: 1 }), recuA: 0 },
      { type: 'answer-result', payload: { isCorrect: true, points: 1100, dansLaGrace: false } },
      { type: 'state', payload: { session: session(), participantId: 'p1', question: null, restantMs: null }, recuA: 0 });

    expect(etat.result).toBeNull();
  });

  it('garde le resultat quand la reconnexion rend la meme question', () => {
    const etat = apres(
      { type: 'question-opened', payload: question({ sessionQuestionId: 'q1', rank: 1 }), recuA: 0 },
      { type: 'answer-result', payload: { isCorrect: true, points: 1100, dansLaGrace: false } },
      { type: 'state', payload: { session: session(), participantId: 'p1', question: question({ sessionQuestionId: 'q1' }), restantMs: 5_000 }, recuA: 0 });

    expect(etat.result?.isCorrect).toBe(true);
  });

  /**
   * Un renvoi apres un refus de forme laissait le refus en place : un second
   * appui partait aussi, et l'ecran finissait par montrer « Juste » et « Tu as
   * deja repondu » ensemble. L'envoi efface ce qui concernait l'envoi d'avant.
   */
  it('efface le refus et le resultat a chaque envoi', () => {
    const etat = apres(
      { type: 'question-opened', payload: question(), recuA: 0 },
      { type: 'answer-refused', payload: { reason: 'InvalidAnswerError' } },
      { type: 'answer-sent' });

    expect(etat.refusal).toBeNull();
    expect(etat.result).toBeNull();
  });
});

describe('reduireQuiz, le choix du nom dans une séance liée', () => {
  const roster = [{ studentId: 'student-lucas', display: 'Lucas M.', taken: false }];
  const waiting: EtatQuiz = { ...ETAT_INITIAL, session: session({ status: 'ouverte', roster }) };

  it('garde le refus d un nom pour l écran de l élève', () => {
    const next = reduireQuiz(waiting, { type: 'claim-refused', payload: { reason: 'StudentAlreadyHeldError' } });
    expect(next.claimRefusal).toBe('StudentAlreadyHeldError');
  });

  it('efface le refus quand l élève choisit de nouveau', () => {
    const refused = reduireQuiz(waiting, { type: 'claim-refused', payload: { reason: 'StudentAlreadyHeldError' } });
    expect(reduireQuiz(refused, { type: 'claim-sent' }).claimRefusal).toBeNull();
  });

  it('efface le refus et la libération quand l élève est assis', () => {
    const refused = reduireQuiz(
      { ...waiting, released: true },
      { type: 'claim-refused', payload: { reason: 'StudentAlreadyHeldError' } });
    const seated = reduireQuiz(refused, {
      type: 'state',
      payload: { session: session({ roster }), participantId: 'participant-lucas', question: null, restantMs: null },
      recuA: 0,
    });
    expect([seated.claimRefusal, seated.released, seated.participantId]).toEqual([null, false, 'participant-lucas']);
  });

  it('sort l appareil dont l enseignante a libéré le nom', () => {
    const seated: EtatQuiz = { ...waiting, participantId: 'participant-lucas' };
    const next = reduireQuiz(seated, { type: 'seat-released' });
    expect([next.released, next.participantId]).toEqual([true, null]);
  });
});

/** Spec of step 2: the copy of a student, as its screen holds it. */
describe('reduireQuiz, evaluation copy', () => {
  const copy = {
    timing: 'global' as const,
    allowGoBack: true,
    closure: { kind: 'open' as const },
    remainingMs: 120_000,
    questions: [{ sessionQuestionId: 'q1', rank: 1, seen: true, answered: false, flagged: false, current: true }],
    current: { question: question({ timeLimitResolved: null, deadlineAt: null }), answer: null },
  };

  it('holds the copy with a local zero computed from the duration, never from an instant', () => {
    const next = reduireQuiz(ETAT_INITIAL, { type: 'attempt', payload: copy, recuA: 5_000 });
    expect(next.copy?.echeanceMs).toBe(125_000);
    expect(next.copy?.current?.question.sessionQuestionId).toBe('q1');
  });

  it('has no local zero without a time limit', () => {
    const next = reduireQuiz(ETAT_INITIAL, { type: 'attempt', payload: { ...copy, remainingMs: null }, recuA: 5_000 });
    expect(next.copy?.echeanceMs).toBeNull();
  });

  it('keeps a refused gesture until the next one leaves, and clears it on a new copy', () => {
    const refused = reduireQuiz(ETAT_INITIAL, { type: 'attempt-refused', payload: { reason: 'AttemptClosedError' } });
    expect(refused.copyRefusal).toBe('AttemptClosedError');
    expect(reduireQuiz(refused, { type: 'attempt-sent' }).copyRefusal).toBeNull();
    expect(reduireQuiz(refused, { type: 'attempt', payload: copy, recuA: 0 }).copyRefusal).toBeNull();
  });

  it('notes which answer was saved last', () => {
    const saved = reduireQuiz(ETAT_INITIAL, { type: 'answer-saved', payload: { sessionQuestionId: 'q1', dansLaGrace: false } });
    expect(saved.saved).toEqual({ sessionQuestionId: 'q1', dansLaGrace: false });
    expect(reduireQuiz(saved, { type: 'answer-sent' }).saved).toBeNull();
  });

  /** E9: the name moved to the reloaded device; this one has none left. */
  it('takes the device out when its name moved elsewhere', () => {
    const seated: EtatQuiz = { ...ETAT_INITIAL, participantId: 'participant-lucas' };
    const next = reduireQuiz(seated, { type: 'seat-moved' });
    expect([next.moved, next.participantId]).toEqual([true, null]);
  });

  it('waits while a key is tried, and lets the student pick a name when it is refused', () => {
    const resuming = reduireQuiz(ETAT_INITIAL, { type: 'resume-sent' });
    expect(resuming.resuming).toBe(true);
    expect(reduireQuiz(resuming, { type: 'resume-refused' }).resuming).toBe(false);
  });
});

/** Independent review of 18/12: a gesture in flight keeps the buttons from sending it twice. */
describe('reduireQuiz, gesture in flight', () => {
  it('marks a gesture in flight until the copy or a refusal comes back', () => {
    const sent = reduireQuiz(ETAT_INITIAL, { type: 'attempt-sent' });
    expect(sent.copyPending).toBe(true);
    expect(reduireQuiz(sent, { type: 'attempt-refused', payload: { reason: 'X' } }).copyPending).toBe(false);
    const copy = {
      timing: 'none' as const, allowGoBack: false, closure: { kind: 'open' as const }, remainingMs: null,
      questions: [], current: null,
    };
    expect(reduireQuiz(sent, { type: 'attempt', payload: copy, recuA: 0 }).copyPending).toBe(false);
  });
});
