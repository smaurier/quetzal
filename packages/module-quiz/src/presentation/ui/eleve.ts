import type { EtatQuiz, QuestionEnCours } from './quiz-socket-state.js';

export type PhaseEleve = 'attente' | 'question' | 'fermee' | 'terminee';

export function phaseEleve(etat: Pick<EtatQuiz, 'session' | 'question' | 'closed' | 'finished'>): PhaseEleve {
  // Le statut seul suffit : une reconnexion après la fin reçoit l'état, mais
  // `session-finished` est déjà parti sans elle.
  if (etat.finished !== null || etat.session?.status === 'terminee') return 'terminee';
  if (etat.question !== null) return 'question';
  if (etat.closed !== null) return 'fermee';
  return 'attente';
}

export type CleEleve =
  | 'error.notOpen'
  | 'error.notFound'
  | 'error.full'
  | 'error.invalidName'
  | 'error.generic'
  | 'tooLate'
  | 'alreadyAnswered'
  | 'teamAlreadyAnswered'
  | 'closed'
  | 'invalidAnswer';

/** La passerelle envoie le NOM de la classe d'erreur : il ne s'affiche jamais tel quel. */
export function cleErreurDEntree(raison: string): CleEleve {
  switch (raison) {
    case 'SessionClosedToJoinError':
      return 'error.notOpen';
    case 'SessionNotFoundError':
      return 'error.notFound';
    case 'SessionFullError':
      return 'error.full';
    case 'InvalidDisplayName':
      return 'error.invalidName';
    default:
      return 'error.generic';
  }
}

/** En équipe (#83), « tu as déjà répondu » serait faux : c'est souvent un coéquipier. */
export function cleDeRefus(raison: string, enEquipe = false): CleEleve {
  switch (raison) {
    case 'AnswerTooLateError':
      return 'tooLate';
    case 'AlreadyAnsweredError':
      return enEquipe ? 'teamAlreadyAnswered' : 'alreadyAnswered';
    case 'NoQuestionOpenError':
      return 'closed';
    case 'InvalidAnswerError':
      return 'invalidAnswer';
    default:
      return 'error.generic';
  }
}

/** Les seuls refus après lesquels réessayer ne changerait rien. */
const REFUS_DEFINITIFS: ReadonlySet<string> = new Set([
  'AnswerTooLateError',
  'AlreadyAnsweredError',
  'NoQuestionOpenError',
]);

/**
 * Tout autre refus n'a rien enregistré (forme, panne passagère) : il rend la
 * main. Sans refus, une réponse partie attend sa suite.
 */
export function peutRepondre(envoye: boolean, refus: string | null, equipeJugee = false): boolean {
  // #83 : le résultat arrive à tous les membres ; la première réponse de l'équipe compte.
  if (equipeJugee) return false;
  if (!envoye) return true;
  return refus !== null && !REFUS_DEFINITIFS.has(refus);
}

export interface MessageDeReponse {
  sessionQuestionId: string;
  optionId?: string;
  value?: string;
}

export function messageDeChoix(question: QuestionEnCours, optionId: string): MessageDeReponse {
  return { sessionQuestionId: question.sessionQuestionId, optionId };
}

/** Non nettoyée : la normalisation appartient au domaine (accents, casse). */
export function messageDeSaisie(question: QuestionEnCours, saisie: string): MessageDeReponse | null {
  if (saisie.trim() === '') return null;
  return { sessionQuestionId: question.sessionQuestionId, value: saisie };
}
