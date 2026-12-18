import { DomainError } from '@quetzal/core';
import type { AnswerMode } from './answer-mode.js';

export class BankNotFoundError extends DomainError {
  constructor(bankId: string) {
    super(`Banque de questions introuvable : ${bankId}`);
  }
}

export class QuestionNotFoundError extends DomainError {
  constructor(questionId: string) {
    super(`Question introuvable : ${questionId}`);
  }
}

/** La raison, pas seulement le mode : « choix » seul n'aide personne à corriger. */
export class InvalidQuestionShapeError extends DomainError {
  constructor(mode: AnswerMode, raison: string) {
    super(`Forme de question invalide en mode ${mode} : ${raison}`);
  }
}

export class SessionNotFoundError extends DomainError {
  constructor(sessionId: string) {
    super(`Séance introuvable : ${sessionId}`);
  }
}

/** La transition demandée, nommée : « invalide » seul n'aide personne. */
export class InvalidSessionTransitionError extends DomainError {
  constructor(depuis: string, vers: string) {
    super(`Transition de séance refusée : ${depuis} vers ${vers}`);
  }
}

export class SessionClosedToJoinError extends DomainError {
  constructor(statut: string) {
    super(`On ne rejoint pas une séance dans l'état ${statut}`);
  }
}

export class SessionFullError extends DomainError {
  constructor(maxParticipants: number) {
    super(`Séance complète : ${maxParticipants} participants`);
  }
}

export class NoQuestionOpenError extends DomainError {
  constructor(sessionId: string) {
    super(`Aucune question ouverte sur la séance ${sessionId}`);
  }
}

export class NoQuestionLeftError extends DomainError {
  constructor(sessionId: string) {
    super(`Plus aucune question à ouvrir sur la séance ${sessionId}`);
  }
}

export class AnswerTooLateError extends DomainError {
  constructor(raison: string) {
    super(`Réponse refusée : ${raison}`);
  }
}

export class AlreadyAnsweredError extends DomainError {
  constructor(participantId: string) {
    super(`Le participant ${participantId} a déjà répondu à cette question`);
  }
}

export class TimeLimitUnresolvableError extends DomainError {
  constructor(rank: number, raison: string) {
    super(`Délai impossible à résoudre pour la question ${String(rank)} : ${raison}`);
  }
}

export class JoinCodeAlreadyUsedError extends DomainError {
  constructor(joinCode: string) {
    super(`Le code de séance ${joinCode} est déjà utilisé`);
  }
}

export class ParticipantIndexTakenError extends DomainError {
  constructor(participantIndex: number) {
    super(`L'index de participant ${String(participantIndex)} est déjà pris dans cette séance`);
  }
}

export class ParticipantNotFoundError extends DomainError {
  constructor(participantId: string) {
    super(`Participant introuvable : ${participantId}`);
  }
}

/** Distincte de `BankNotFoundError` : la seance existe, c'est sa banque qui n'existe plus. */
export class SessionBankDeletedError extends DomainError {
  constructor(sessionId: string) {
    super(`La banque de la seance ${sessionId} a ete supprimee : plus rien a figer`);
  }
}

export class EmptyBankError extends DomainError {
  constructor(bankId: string) {
    super(`La banque ${bankId} ne contient aucune question`);
  }
}

/** Une réponse qui ne désigne rien sur la question visée : refusée, jamais comptée fausse. */
export class InvalidAnswerError extends DomainError {
  constructor(raison: string) {
    super(`Réponse irrecevable : ${raison}`);
  }
}

export class InvalidStudentNameError extends DomainError {
  constructor(raison: string) {
    super(`Nom d'élève invalide : ${raison}`);
  }
}

export class InvalidExtraTimeError extends DomainError {
  constructor(raison: string) {
    super(`Aménagement de temps invalide : ${raison}`);
  }
}

export class RosterNotFoundError extends DomainError {
  constructor(rosterId: string) {
    super(`Classe introuvable : ${rosterId}`);
  }
}

export class StudentNotFoundError extends DomainError {
  constructor(studentId: string) {
    super(`Élève introuvable : ${studentId}`);
  }
}

/** Spec L3 : deux noms que l'écran de l'élève ne distingue pas. */
export class StudentNameTakenError extends DomainError {
  constructor(display: string) {
    super(`Un élève de cette classe s'appelle déjà ${display}`);
  }
}

export class RosterFullError extends DomainError {
  constructor(max: number) {
    super(`Une classe compte ${String(max)} élèves au plus`);
  }
}

export class StudentNotInRosterError extends DomainError {
  constructor(studentId: string) {
    super(`L'élève ${studentId} n'est pas dans la classe de cette séance`);
  }
}

/** Spec L7 : refusé, jamais repris ; c'est l'enseignante qui libère un nom. */
export class StudentAlreadyHeldError extends DomainError {
  constructor(studentId: string) {
    super(`Le nom de l'élève ${studentId} est déjà pris dans cette séance`);
  }
}

export class GuestAlreadySeatedError extends DomainError {
  constructor(studentId: string) {
    super(`Cet appareil tient déjà un nom, il ne peut pas prendre celui de l'élève ${studentId}`);
  }
}

/** Rien ne place un invité anonyme dans une séance liée à une classe : il choisit son nom. */
export class RosterSessionNeedsClaimError extends DomainError {
  constructor(sessionId: string) {
    super(`La séance ${sessionId} est liée à une classe : l'élève choisit son nom`);
  }
}

export class SessionWithoutRosterError extends DomainError {
  constructor(sessionId: string) {
    super(`La séance ${sessionId} n'est liée à aucune classe`);
  }
}

/** Spec liste de classe, L7 : dans une séance liée, seul l'appareil qui tient le nom répond. */
export class SeatNotHeldError extends DomainError {
  constructor(participantId: string) {
    super(`Cet appareil ne tient plus le nom du participant ${participantId}`);
  }
}

/** Relecture du 17/12 : pas de suppression tant qu'une séance non terminée s'en sert, brouillon compris. */
export class RosterInUseError extends DomainError {
  constructor(target: string) {
    super(`Une séance non terminée se sert de ${target} : la terminer ou la supprimer d'abord`);
  }
}

/** Spec of step 2, E2, E3 and E5: the settings of an evaluation do not hold together. */
export class InvalidEvaluationSettingsError extends DomainError {
  constructor(reason: string) {
    super(`Réglages d'évaluation refusés : ${reason}`);
  }
}

/** Spec of step 2: no copy for this participant, or it vanished right after being written. */
export class AttemptNotFoundError extends DomainError {
  constructor(participantId: string) {
    super(`Aucune copie pour le participant ${participantId}`);
  }
}

/** Spec of step 2: a gesture of the copy, on a session that is not an evaluation. */
export class NotAnEvaluationError extends DomainError {
  constructor(sessionId: string) {
    super(`La séance ${sessionId} n'est pas une évaluation`);
  }
}

/** Spec of step 2, E4: « Commencer » waits for the teacher to launch, and nothing starts once it ended. */
export class EvaluationNotRunningError extends DomainError {
  constructor(status: string) {
    super(`L'évaluation n'est pas en cours (${status})`);
  }
}

/** Spec of step 2, E6: the copy was handed in, ran out, or the teacher ended the evaluation. */
export class AttemptClosedError extends DomainError {
  constructor(reason: string) {
    super(`La copie est close (${reason})`);
  }
}

/** Spec of step 2, E5: a gesture the settings of this evaluation do not offer. */
export class GestureNotAllowedError extends DomainError {
  constructor(gesture: string) {
    super(`Geste refusé par les réglages de l'évaluation : ${gesture}`);
  }
}

/** Spec of step 2, E9: the key is unknown, was served already, or its name was released. */
export class SeatKeyRejectedError extends DomainError {
  constructor(sessionId: string) {
    super(`Clé de place refusée dans la séance ${sessionId}`);
  }
}
