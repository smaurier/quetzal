import { describe, expect, it } from 'vitest';
import {
  JALONS_EVALUATION_SECONDES,
  aRevoir,
  cleDeRefusCopie,
  dureeLisible,
  estDerniere,
  etatFrise,
  gesteAuZero,
  phaseCopie,
  voisines,
} from './copie.js';
import type { CopieEnCours, FriseVue, SessionVue } from './quiz-socket-state.js';

function session(partiel: Partial<SessionVue> = {}): SessionVue {
  return { id: 's1', status: 'en-cours', mode: 'evaluation', joinCode: 'ABC123', questionCount: 3, participants: [], roster: [], ...partiel };
}

function case_(rank: number, partiel: Partial<FriseVue> = {}): FriseVue {
  return { sessionQuestionId: `q${rank}`, rank, seen: false, answered: false, flagged: false, current: false, ...partiel };
}

function copie(partiel: Partial<CopieEnCours> = {}): CopieEnCours {
  return {
    timing: 'global',
    allowGoBack: false,
    closure: { kind: 'open' },
    remainingMs: 60_000,
    echeanceMs: 60_000,
    questions: [case_(1, { seen: true, current: true }), case_(2), case_(3)],
    current: null,
    ...partiel,
  };
}

/** Spec of step 2, E4 to E6: what the student's screen shows of an evaluation. */
describe('phaseCopie', () => {
  it('waits for the teacher, then offers « Commencer », then shows the copy, then closes it', () => {
    expect(phaseCopie({ session: null, copy: null })).toBe('connecting');
    expect(phaseCopie({ session: session({ status: 'ouverte' }), copy: null })).toBe('waiting');
    expect(phaseCopie({ session: session(), copy: null })).toBe('ready');
    expect(phaseCopie({ session: session(), copy: copie() })).toBe('writing');
    expect(phaseCopie({ session: session(), copy: copie({ closure: { kind: 'closed', reason: 'submitted' } }) })).toBe('closed');
    expect(phaseCopie({ session: session({ status: 'terminee' }), copy: copie() })).toBe('closed');
    expect(phaseCopie({ session: session({ status: 'terminee' }), copy: null })).toBe('closed');
  });
});

describe('etatFrise', () => {
  it('tells an answered question, a question left without answer, and one not seen yet', () => {
    expect([
      etatFrise(case_(1, { seen: true, answered: true })),
      etatFrise(case_(2, { seen: true })),
      etatFrise(case_(3)),
    ]).toEqual(['answered', 'unanswered', 'unseen']);
  });
});

/** E6: before handing in, what is left without an answer, and what was marked « à revoir ». */
describe('aRevoir', () => {
  it('lists the questions without an answer and the flagged ones', () => {
    const copy = copie({
      questions: [case_(1, { seen: true, answered: true, flagged: true }), case_(2, { seen: true }), case_(3)],
    });
    expect(aRevoir(copy)).toEqual({ unanswered: ['q2', 'q3'], flagged: ['q1'] });
  });
});

describe('estDerniere and voisines', () => {
  it('knows the last question, and the questions around the current one', () => {
    expect(estDerniere(copie())).toBe(false);
    const last = copie({ questions: [case_(1, { seen: true }), case_(2, { seen: true }), case_(3, { seen: true, current: true })] });
    expect(estDerniere(last)).toBe(true);
    expect(voisines(last)).toEqual({ previous: 'q2', next: null });
    expect(voisines(copie())).toEqual({ previous: null, next: 'q2' });
  });
});

/** E4: at its zero, the screen moves on per question, hands the copy in under a global limit. */
describe('gesteAuZero', () => {
  it('moves on per question, hands in under a global limit, and does nothing without a limit', () => {
    expect(gesteAuZero(copie({ timing: 'per_question' }))).toBe('next');
    expect(gesteAuZero(copie({ timing: 'global' }))).toBe('submit');
    expect(gesteAuZero(copie({ timing: 'none', remainingMs: null, echeanceMs: null }))).toBeNull();
    expect(gesteAuZero(copie({ closure: { kind: 'closed', reason: 'expired' } }))).toBeNull();
  });
});

describe('cleDeRefusCopie', () => {
  it('turns the error name into a sentence for the student, never a technical one', () => {
    expect(cleDeRefusCopie('AttemptClosedError')).toBe('copy.refusedClosed');
    expect(cleDeRefusCopie('AnswerTooLateError')).toBe('copy.refusedLate');
    expect(cleDeRefusCopie('EvaluationNotRunningError')).toBe('copy.refusedNotRunning');
    expect(cleDeRefusCopie('TypeError')).toBe('copy.refusedGeneric');
  });
});

/** E4 and § 7: a long time limit is read in minutes, and announced at a few milestones only. */
describe('dureeLisible and the milestones', () => {
  it('writes minutes and seconds, and hours when there are some', () => {
    expect([dureeLisible(65), dureeLisible(9), dureeLisible(3_725)]).toEqual(['1:05', '0:09', '1:02:05']);
  });

  it('announces ten, five and one minute, then the last seconds', () => {
    expect(JALONS_EVALUATION_SECONDES).toEqual([600, 300, 60, 30, 10]);
  });
});
