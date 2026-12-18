import { describe, expect, it } from 'vitest';
import {
  cleDeRefus,
  cleErreurDEntree,
  messageDeChoix,
  messageDeSaisie,
  peutRepondre,
  phaseEleve,
  claimRefusalKey,
  mustPickName,
  rosterHint,
} from './eleve.js';
import type { EtatQuiz, FermetureVue, FinVue, QuestionEnCours, SessionVue } from './quiz-socket-state.js';

/**
 * La logique de l'ecran eleve, sortie du JSX pour etre prouvable : c'est le
 * telephone d'un eleve de college, et chaque branche fausse y devient un
 * ecran bloque devant la classe.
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

function question(partiel: Partial<QuestionEnCours> = {}): QuestionEnCours {
  return {
    sessionQuestionId: 'q1',
    rank: 1,
    prompt: 'Capitale du Mexique ?',
    imageId: null,
    imageAlt: null,
    answerMode: 'choix',
    timeLimitResolved: 20,
    deadlineAt: null,
    options: [],
    echeanceMs: null,
    ...partiel,
  };
}

const fermee: FermetureVue = { sessionQuestionId: 'q1', rank: 1, answerCount: 3, correctCount: 2 };
const fin: FinVue = { questionCount: 3, classement: [] };

function etat(partiel: Partial<EtatQuiz> = {}): EtatQuiz {
  return {
    session: session(),
    participantId: 'p1',
    question: null,
    closed: null,
    result: null,
    refusal: null,
    claimRefusal: null,
    released: false,
    finished: null,
    error: null,
    copy: null,
    copyRefusal: null,
    copyPending: false,
    saved: null,
    moved: false,
    resuming: false,
    ...partiel,
  };
}

describe('phaseEleve', () => {
  it('fait attendre tant qu aucun etat n est arrive', () => {
    expect(phaseEleve(etat({ session: null }))).toBe('attente');
  });

  it('fait attendre une seance ouverte mais pas commencee', () => {
    expect(phaseEleve(etat({ session: session({ status: 'ouverte' }) }))).toBe('attente');
  });

  it('montre la question ouverte', () => {
    expect(phaseEleve(etat({ question: question() }))).toBe('question');
  });

  it('dit que la question est fermee entre deux questions', () => {
    expect(phaseEleve(etat({ closed: fermee }))).toBe('fermee');
  });

  it('montre la fin quand le podium est arrive', () => {
    expect(phaseEleve(etat({ finished: fin }))).toBe('terminee');
  });

  /**
   * ⛔ Une reconnexion APRES la fin recoit l'etat (statut `terminee`) mais pas
   * `session-finished`, deja parti. Sans ce cas, l'eleve dont le wifi a lache
   * a la derniere question attendrait une question qui ne viendra jamais.
   */
  it('montre la fin a une reconnexion apres la fin, sans podium', () => {
    expect(phaseEleve(etat({ session: session({ status: 'terminee' }) }))).toBe('terminee');
  });
});

describe('cleErreurDEntree', () => {
  it('traduit chaque refus d entree connu', () => {
    expect(cleErreurDEntree('SessionClosedToJoinError')).toBe('error.notOpen');
    expect(cleErreurDEntree('SessionNotFoundError')).toBe('error.notFound');
    expect(cleErreurDEntree('SessionFullError')).toBe('error.full');
    expect(cleErreurDEntree('InvalidDisplayName')).toBe('error.invalidName');
  });

  /** Le loto montrait « GameNotRunningError » a un eleve de college. */
  it('ne laisse jamais passer un nom de classe d erreur', () => {
    expect(cleErreurDEntree('InternalError')).toBe('error.generic');
    expect(cleErreurDEntree('NimporteQuoiError')).toBe('error.generic');
  });
});

describe('cleDeRefus', () => {
  it('traduit chaque refus de reponse connu', () => {
    expect(cleDeRefus('AnswerTooLateError')).toBe('tooLate');
    expect(cleDeRefus('AlreadyAnsweredError')).toBe('alreadyAnswered');
    expect(cleDeRefus('NoQuestionOpenError')).toBe('closed');
    expect(cleDeRefus('InvalidAnswerError')).toBe('invalidAnswer');
  });

  it('ne laisse jamais passer un nom de classe d erreur', () => {
    expect(cleDeRefus('InternalError')).toBe('error.generic');
  });

  /** « Tu as deja repondu » serait faux pour l eleve dont c est le coequipier qui a repondu. */
  it('dit que l equipe a deja repondu, en equipe', () => {
    expect(cleDeRefus('AlreadyAnsweredError', true)).toBe('teamAlreadyAnswered');
    expect(cleDeRefus('AnswerTooLateError', true)).toBe('tooLate');
  });
});

describe('peutRepondre', () => {
  it('laisse repondre tant que rien n est parti', () => {
    expect(peutRepondre(false, null)).toBe(true);
  });

  /**
   * Issue #83 : en equipe, le resultat arrive a TOUS les membres (salle du
   * participant). Le coequipier qui n a rien envoye ne doit plus pouvoir
   * repondre : la premiere reponse de l equipe compte (decision du 10/12).
   */
  it('bloque un coequipier des que l equipe a recu son resultat', () => {
    expect(peutRepondre(false, null, true)).toBe(false);
  });

  /** ⛔ Un double appui enverrait deux reponses ; la seconde serait refusee, et affichee. */
  it('bloque des que la reponse est partie', () => {
    expect(peutRepondre(true, null)).toBe(false);
  });

  /** Une reponse mal formee n'a rien enregistre : la refaire est legitime. */
  it('rend la main apres un refus de forme', () => {
    expect(peutRepondre(true, 'InvalidAnswerError')).toBe(true);
  });

  /**
   * Relecture du 10/12 : une panne passagere (base indisponible, la passerelle
   * envoie `InternalError`) n'a rien enregistre non plus. Bloquer l'eleve
   * jusqu'a la fin de la question lui ferait perdre un point qu'il peut encore
   * gagner.
   */
  it('rend la main apres un refus qui n a rien enregistre', () => {
    expect(peutRepondre(true, 'InternalError')).toBe(true);
    expect(peutRepondre(true, 'QuestionNotFoundError')).toBe(true);
  });

  /** Trop tard, deja repondu, question fermee : reessayer ne changerait rien. */
  it('ne rend pas la main apres un refus definitif', () => {
    expect(peutRepondre(true, 'AnswerTooLateError')).toBe(false);
    expect(peutRepondre(true, 'AlreadyAnsweredError')).toBe(false);
    expect(peutRepondre(true, 'NoQuestionOpenError')).toBe(false);
  });
});

describe('messageDeChoix', () => {
  /**
   * ⛔ `sessionQuestionId` est OBLIGATOIRE pour la passerelle : sans lui, une
   * reponse de grace pour N serait jugee sur N+1. Un message qui l'oublie est
   * refuse en `InvalidAnswerError`, donc AUCUN eleve ne pourrait repondre.
   */
  it('porte la question visee et la proposition choisie', () => {
    expect(messageDeChoix(question({ sessionQuestionId: 'q7' }), 'o2')).toEqual({
      sessionQuestionId: 'q7',
      optionId: 'o2',
    });
  });
});

describe('messageDeSaisie', () => {
  it('porte la question visee et la saisie telle quelle', () => {
    expect(messageDeSaisie(question({ sessionQuestionId: 'q7', answerMode: 'saisie' }), ' Mexico ')).toEqual({
      sessionQuestionId: 'q7',
      value: ' Mexico ',
    });
  });

  /** Une saisie vide serait comptee fausse (D5) : c'est un appui par erreur, pas une reponse. */
  it('n envoie rien pour une saisie vide ou faite d espaces', () => {
    expect(messageDeSaisie(question({ answerMode: 'saisie' }), '')).toBeNull();
    expect(messageDeSaisie(question({ answerMode: 'saisie' }), '   ')).toBeNull();
  });
});

describe('le choix du nom, dans une séance liée', () => {
  const roster = [{ studentId: 'student-lucas', display: 'Lucas M.', taken: false }];
  const base = {
    session: { id: 's1', status: 'ouverte', mode: 'controle', joinCode: 'ABCD1234', questionCount: 2, participants: [], roster },
    participantId: null,
    released: false,
  } as const;

  it('fait choisir son nom à un appareil sans place dans une séance liée', () => {
    expect(mustPickName(base)).toBe(true);
  });

  it('ne le fait pas choisir une fois assis, ni dans une séance sans classe, ni une fois libéré', () => {
    expect(mustPickName({ ...base, participantId: 'participant-lucas' })).toBe(false);
    expect(mustPickName({ ...base, session: { ...base.session, roster: null } })).toBe(false);
    expect(mustPickName({ ...base, released: true })).toBe(false);
    expect(mustPickName({ ...base, session: null })).toBe(false);
  });

  it('traduit chaque refus du domaine, jamais par son nom de classe', () => {
    expect(claimRefusalKey('StudentAlreadyHeldError')).toBe('claim.taken');
    expect(claimRefusalKey('GuestAlreadySeatedError')).toBe('claim.alreadySeated');
    expect(claimRefusalKey('StudentNotInRosterError')).toBe('claim.unknown');
    expect(claimRefusalKey('SessionClosedToJoinError')).toBe('error.notOpen');
    expect(claimRefusalKey('InternalError')).toBe('claim.failed');
  });

  it('lit dans le lien du QR qu une séance est liée à une classe', () => {
    expect(rosterHint('?tenantId=t-1&roster=1')).toBe(true);
    expect(rosterHint('?tenantId=t-1')).toBe(false);
    expect(rosterHint('')).toBe(false);
  });
});
