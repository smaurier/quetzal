import type { CopieEnCours, EtatQuiz, FriseVue } from './quiz-socket-state.js';

/** Spec of step 2, § 7: ten, five and one minute, then the last seconds; never every second. */
export const JALONS_EVALUATION_SECONDES = [600, 300, 60, 30, 10] as const;

export type PhaseCopie = 'connecting' | 'waiting' | 'ready' | 'writing' | 'closed';

/** E4 and E6: wait for the teacher, « Commencer », the copy, then the copy closed. */
export function phaseCopie(etat: Pick<EtatQuiz, 'session' | 'copy'>): PhaseCopie {
  if (etat.session === null) return 'connecting';
  if (etat.session.status === 'terminee') return 'closed';
  if (etat.copy !== null) return etat.copy.closure.kind === 'closed' ? 'closed' : 'writing';
  return etat.session.status === 'en-cours' ? 'ready' : 'waiting';
}

export type EtatDeCase = 'answered' | 'unanswered' | 'unseen';

/** E5: the state of a question in the frise, said in words, never by a colour alone (RGAA 3.1). */
export function etatFrise(entry: FriseVue): EtatDeCase {
  if (entry.answered) return 'answered';
  return entry.seen ? 'unanswered' : 'unseen';
}

/** E6: before handing in, what is left without an answer, and what was marked « à revoir ». */
export function aRevoir(copy: CopieEnCours): { unanswered: string[]; flagged: string[] } {
  return {
    unanswered: copy.questions.filter((entry) => !entry.answered).map((entry) => entry.sessionQuestionId),
    flagged: copy.questions.filter((entry) => entry.flagged).map((entry) => entry.sessionQuestionId),
  };
}

function indexCourant(copy: CopieEnCours): number {
  return copy.questions.findIndex((entry) => entry.current);
}

/** A linear copy hands in from its last question: « Rendre ma copie » takes the place of « Suivante ». */
export function estDerniere(copy: CopieEnCours): boolean {
  const index = indexCourant(copy);
  return index !== -1 && index === copy.questions.length - 1;
}

/** With going back, « Précédente » and « Suivante » show the questions around the current one. */
export function voisines(copy: CopieEnCours): { previous: string | null; next: string | null } {
  const index = indexCourant(copy);
  if (index === -1) return { previous: null, next: null };
  return {
    previous: copy.questions[index - 1]?.sessionQuestionId ?? null,
    next: copy.questions[index + 1]?.sessionQuestionId ?? null,
  };
}

/**
 * E4: what the screen does at its zero. Per question, the server opens the next one; under a global
 * limit, the copy is handed in. The server judges either way: a zero reached early by a fast clock
 * costs the student milliseconds, never a question.
 */
export function gesteAuZero(copy: CopieEnCours): 'next' | 'submit' | null {
  if (copy.closure.kind === 'closed' || copy.echeanceMs === null) return null;
  if (copy.timing === 'per_question') return 'next';
  return copy.timing === 'global' ? 'submit' : null;
}

/** The name of the domain error, turned into a sentence for the student, never a technical one. */
export function cleDeRefusCopie(reason: string): string {
  switch (reason) {
    case 'AttemptClosedError':
      return 'copy.refusedClosed';
    case 'AnswerTooLateError':
      return 'copy.refusedLate';
    case 'EvaluationNotRunningError':
      return 'copy.refusedNotRunning';
    default:
      return 'copy.refusedGeneric';
  }
}

/** « 1:05 », « 1:02:05 »: a long limit is read in minutes. */
export function dureeLisible(totalSeconds: number): string {
  const hours = Math.floor(totalSeconds / 3_600);
  const minutes = Math.floor((totalSeconds % 3_600) / 60);
  const seconds = totalSeconds % 60;
  const ss = String(seconds).padStart(2, '0');
  return hours > 0 ? `${String(hours)}:${String(minutes).padStart(2, '0')}:${ss}` : `${String(minutes)}:${ss}`;
}
