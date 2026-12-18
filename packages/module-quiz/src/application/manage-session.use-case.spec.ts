import { describe, it, expect } from 'vitest';
import {
  BankNotFoundError,
  EmptyBankError,
  InvalidEvaluationSettingsError,
  InvalidSessionTransitionError,
  JoinCodeAlreadyUsedError,
  ParticipantNotFoundError,
  RosterNotFoundError,
  SessionBankDeletedError,
  SessionNotFoundError,
  TimeLimitUnresolvableError,
} from '../domain/errors.js';
import { ROSTER_MAX_STUDENTS } from '../domain/roster.js';
import { ManageSessionUseCase, scoresDesQuestionsFermees } from './manage-session.use-case.js';
import {
  FakeQuestionBankRepository,
  FakeSessionRepository,
  bankOf,
  frozenQuestionOf,
  questionOf,
  sessionOf,
} from './testing/fake-repositories.js';
import { FakeRosterRepository } from './testing/fake-roster-repository.js';

type NouvelleSeance = Parameters<FakeSessionRepository['create']>[0];

/**
 * La base est seule juge de l'unicite : entre le `findByJoinCode` et le
 * `create`, une autre seance peut prendre le code. Cette doublure rejoue cette
 * course en levant au premier `create`, alors que `findByJoinCode` a dit libre.
 */
class SessionsQuiPerdentLaCourse extends FakeSessionRepository {
  readonly codesTentes: string[] = [];

  override async create(input: NouvelleSeance) {
    this.codesTentes.push(input.joinCode);
    if (this.codesTentes.length === 1) throw new JoinCodeAlreadyUsedError(input.joinCode);
    return super.create(input);
  }
}

class SessionsToujoursPrises extends FakeSessionRepository {
  readonly refus: JoinCodeAlreadyUsedError[] = [];

  override async create(input: NouvelleSeance): Promise<never> {
    const refus = new JoinCodeAlreadyUsedError(input.joinCode);
    this.refus.push(refus);
    throw refus;
  }
}

class SessionsEnPanne extends FakeSessionRepository {
  appels = 0;
  readonly panne = new Error('base injoignable');

  override async create(): Promise<never> {
    this.appels += 1;
    throw this.panne;
  }
}

const CREATION = {
  deckId: 'bank-1', mode: 'defi', maxParticipants: 6,
  defaultTimeLimit: 20, createdBy: 'u-1',
} as const;

function build() {
  const banks = new FakeQuestionBankRepository();
  const sessions = new FakeSessionRepository();
  const useCase = new ManageSessionUseCase(sessions, banks, new FakeRosterRepository());
  return { banks, sessions, useCase };
}

describe('ManageSessionUseCase, creation', () => {
  it('cree une seance en brouillon avec un code d entree', async () => {
    const { banks, useCase } = build();
    banks.add(bankOf(4));

    const session = await useCase.create({
      deckId: 'bank-1',
      mode: 'defi',
      maxParticipants: 6,
      defaultTimeLimit: 20,
      createdBy: 'u-1',
    });

    expect(session.status).toBe('brouillon');
    expect(session.joinCode).toMatch(/^[A-Z0-9]{8}$/);
  });

  /**
   * ⛔ Deux seances ne doivent pas partager un code : les eleves scannent un QR
   * code, et deux classes voisines tomberaient dans la meme partie.
   */
  it('ne frappe pas deux fois le meme code d entree', async () => {
    const { banks, useCase } = build();
    banks.add(bankOf(4));

    const codes = new Set<string>();
    for (let i = 0; i < 40; i += 1) {
      const s = await useCase.create({
        deckId: 'bank-1', mode: 'defi', maxParticipants: 6,
        defaultTimeLimit: 20, createdBy: 'u-1',
      });
      codes.add(s.joinCode);
    }
    expect(codes.size).toBe(40);
  });

  it('refuse une banque inconnue', async () => {
    const { useCase } = build();
    await expect(
      useCase.create({
        deckId: 'fantome', mode: 'defi', maxParticipants: 6,
        defaultTimeLimit: 20, createdBy: 'u-1',
      })).rejects.toThrow(BankNotFoundError);
  });
});

describe('ManageSessionUseCase, collision du code d entree', () => {
  it('retente un autre code quand la base refuse le premier', async () => {
    const banks = new FakeQuestionBankRepository();
    banks.add(bankOf(1));
    const sessions = new SessionsQuiPerdentLaCourse();
    const useCase = new ManageSessionUseCase(sessions, banks, new FakeRosterRepository());

    const session = await useCase.create(CREATION);

    expect(sessions.codesTentes).toHaveLength(2);
    expect(session.joinCode).toBe(sessions.codesTentes[1]);
    expect(await sessions.findById(session.id)).not.toBeNull();
  });

  it('laisse remonter intacte toute autre erreur de la base, sans retenter', async () => {
    const banks = new FakeQuestionBankRepository();
    banks.add(bankOf(1));
    const sessions = new SessionsEnPanne();
    const useCase = new ManageSessionUseCase(sessions, banks, new FakeRosterRepository());

    await expect(useCase.create(CREATION)).rejects.toBe(sessions.panne);
    expect(sessions.appels).toBe(1);
  });

  /** Une seance « introuvable » se traduirait en 404 : c'est le refus de la base qui dit vrai. */
  it('abandonne apres dix refus en relancant le dernier refus de la base', async () => {
    const banks = new FakeQuestionBankRepository();
    banks.add(bankOf(1));
    const sessions = new SessionsToujoursPrises();
    const useCase = new ManageSessionUseCase(sessions, banks, new FakeRosterRepository());

    const echec = useCase.create(CREATION);

    await expect(echec).rejects.toBeInstanceOf(JoinCodeAlreadyUsedError);
    expect(sessions.refus).toHaveLength(10);
    await expect(echec).rejects.toBe(sessions.refus[9]);
  });
});

describe('ManageSessionUseCase, ouverture', () => {
  it('passe de brouillon a ouverte', async () => {
    const { sessions, useCase } = build();
    sessions.add(sessionOf({ status: 'brouillon', questions: [] }));

    await useCase.open({ sessionId: 'session-1' });

    expect((await sessions.findById('session-1'))?.status).toBe('ouverte');
  });

  it('refuse d ouvrir une seance deja en cours', async () => {
    const { sessions, useCase } = build();
    sessions.add(sessionOf({ status: 'en-cours' }));

    await expect(useCase.open({ sessionId: 'session-1' })).rejects.toThrow(
      InvalidSessionTransitionError);
  });

  it('refuse une seance inconnue', async () => {
    const { useCase } = build();
    await expect(useCase.open({ sessionId: 'fantome' })).rejects.toThrow(SessionNotFoundError);
  });
});

describe('ManageSessionUseCase, demarrage et figement', () => {
  /**
   * ⛔ LE COEUR DE D10. Au demarrage, la banque est COPIEE sur la seance, avec
   * son delai deja resolu. Rien ne relira la question vivante ensuite.
   */
  it('fige la banque au demarrage, avec les delais resolus', async () => {
    const { banks, sessions, useCase } = build();
    banks.add(bankOf(0, {
      questions: [
        questionOf(1, { timeLimit: 45 }),
        questionOf(2, { timeLimit: null }),
      ],
    }));
    sessions.add(sessionOf({ status: 'ouverte', questions: [], defaultTimeLimit: 20 }));

    await useCase.start({ sessionId: 'session-1' });

    const session = await sessions.findById('session-1');
    expect(session?.status).toBe('en-cours');
    expect(session?.questions.map((q) => q.timeLimitResolved)).toEqual([45, 20]);
  });

  /**
   * ⛔ Une correction de la question APRES le demarrage ne doit rien changer a
   * la seance en cours. C'est la raison d'etre du figement, et le test le
   * prouve en modifiant la banque entre les deux.
   */
  it('ignore une correction de la banque faite apres le demarrage', async () => {
    const { banks, sessions, useCase } = build();
    banks.add(bankOf(0, { questions: [questionOf(1, { prompt: 'avant', timeLimit: 30 })] }));
    sessions.add(sessionOf({ status: 'ouverte', questions: [], defaultTimeLimit: 20 }));

    await useCase.start({ sessionId: 'session-1' });
    const questionId = (await banks.findById('bank-1'))!.questions[0]!.id;
    await banks.updateQuestion(questionId, { prompt: 'apres', timeLimit: 90 });

    const session = await sessions.findById('session-1');
    expect(session?.questions[0]?.prompt).toBe('avant');
    expect(session?.questions[0]?.timeLimitResolved).toBe(30);
  });

  /**
   * ⛔ En mode controle, aucun delai n'est fige, et ce n'est pas un refus : D6
   * retire le minuteur de ce mode, donc WCAG 2.2.1 ne s'y applique pas.
   */
  it('fige des delais nuls en mode controle, meme si la question en porte un', async () => {
    const { banks, sessions, useCase } = build();
    banks.add(bankOf(0, { questions: [questionOf(1, { timeLimit: 45 })] }));
    sessions.add(sessionOf({ status: 'ouverte', mode: 'controle', questions: [], defaultTimeLimit: null }));

    await useCase.start({ sessionId: 'session-1' });

    expect((await sessions.findById('session-1'))?.questions[0]?.timeLimitResolved).toBeNull();
  });

  /**
   * ⛔ ET LE REFUS QUI SAUVE LA SEANCE. Une question de defi sans delai ni
   * defaut de session est injouable. Refuser AU DEMARRAGE, donc avant que la
   * classe regarde l'ecran, est tout l'interet : le decouvrir en jouant serait
   * le pire moment.
   */
  it('refuse de demarrer un defi dont une question n a aucun delai resoluble', async () => {
    const { banks, sessions, useCase } = build();
    banks.add(bankOf(0, {
      questions: [questionOf(1, { timeLimit: 20 }), questionOf(2, { timeLimit: null })],
    }));
    sessions.add(sessionOf({ status: 'ouverte', questions: [], defaultTimeLimit: null }));

    await expect(useCase.start({ sessionId: 'session-1' })).rejects.toThrow(
      TimeLimitUnresolvableError);
  });

  /** Le second refus de `resoudreLeDelai` : un delai hors bornes est un echec, pas un delai. */
  it('refuse de demarrer un defi dont une question a un delai hors bornes', async () => {
    const { banks, sessions, useCase } = build();
    banks.add(bankOf(0, { questions: [questionOf(1, { timeLimit: 600 })] }));
    sessions.add(sessionOf({ status: 'ouverte', questions: [], defaultTimeLimit: 20 }));

    await expect(useCase.start({ sessionId: 'session-1' })).rejects.toThrow(
      TimeLimitUnresolvableError);
    expect((await sessions.findById('session-1'))?.questions).toHaveLength(0);
  });

  it('ne fige rien du tout quand une seule question est irresoluble', async () => {
    const { banks, sessions, useCase } = build();
    banks.add(bankOf(0, {
      questions: [questionOf(1, { timeLimit: 20 }), questionOf(2, { timeLimit: null })],
    }));
    sessions.add(sessionOf({ status: 'ouverte', questions: [], defaultTimeLimit: null }));

    await expect(useCase.start({ sessionId: 'session-1' })).rejects.toThrow(
      TimeLimitUnresolvableError);

    // Tout ou rien : une seance a moitie figee est le pire etat possible.
    expect((await sessions.findById('session-1'))?.questions).toHaveLength(0);
    expect((await sessions.findById('session-1'))?.status).toBe('ouverte');
  });

  it('refuse de demarrer une banque vide', async () => {
    const { banks, sessions, useCase } = build();
    banks.add(bankOf(0, { questions: [] }));
    sessions.add(sessionOf({ status: 'ouverte', questions: [] }));

    await expect(useCase.start({ sessionId: 'session-1' })).rejects.toBeInstanceOf(EmptyBankError);
    expect((await sessions.findById('session-1'))?.status).toBe('ouverte');
  });

  /**
   * Supprimer une banque garde ses seances (tache 6b) : une seance pas encore
   * demarree n'a plus rien a figer. Le refus est typé pour que l'ecran dise
   * « banque supprimee », pas « banque introuvable » sur un identifiant nul.
   */
  it('refuse de demarrer une seance dont la banque a ete supprimee, sans rien ecrire', async () => {
    const { sessions, useCase } = build();
    sessions.add(sessionOf({ status: 'ouverte', deckId: null, questions: [] }));

    await expect(useCase.start({ sessionId: 'session-1' })).rejects.toBeInstanceOf(SessionBankDeletedError);
    const session = await sessions.findById('session-1');
    expect(session?.status).toBe('ouverte');
    expect(session?.questions).toEqual([]);
  });

  it('refuse de demarrer depuis un brouillon, sans passer par ouverte', async () => {
    const { banks, sessions, useCase } = build();
    banks.add(bankOf(2));
    sessions.add(sessionOf({ status: 'brouillon', questions: [] }));

    await expect(useCase.start({ sessionId: 'session-1' })).rejects.toThrow(
      InvalidSessionTransitionError);
    const session = await sessions.findById('session-1');
    expect(session?.status).toBe('brouillon');
    expect(session?.questions).toEqual([]);
  });

  /**
   * ⛔ D10 champ par champ : la copie figee est la seule que la seance lira.
   * Un champ oublie au figement (image, texte alternatif, reponses acceptees,
   * regles de saisie) disparaitrait en seance sans qu'aucune autre assertion
   * ne le voie. Valeurs choisies differentes des defauts, expres.
   */
  it('fige chaque champ de chaque question, a l identique', async () => {
    const { banks, sessions, useCase } = build();
    const aImage = questionOf(1, {
      prompt: 'Que montre l image ?',
      imageId: 'img-1',
      imageAlt: 'Une chaise en bois',
      timeLimit: 30,
      options: [
        { id: 'o-a', rank: 1, label: null, imageId: 'img-o', imageAlt: 'Une table', isCorrect: false },
        { id: 'o-b', rank: 2, label: 'la silla', imageId: null, imageAlt: null, isCorrect: true },
      ],
    });
    const aSaisie = questionOf(2, {
      prompt: 'Ecris « chaise » en espagnol',
      answerMode: 'saisie',
      timeLimit: null,
      regles: { accentsSensibles: false, casseSensible: true },
      options: [],
      acceptedAnswers: ['silla', 'la silla'],
    });
    banks.add(bankOf(0, { questions: [aImage, aSaisie] }));
    sessions.add(sessionOf({ status: 'ouverte', questions: [], defaultTimeLimit: 15 }));

    await useCase.start({ sessionId: 'session-1' });

    const figee = (q: typeof aImage, timeLimitResolved: number) => ({
      id: expect.any(String),
      rank: q.rank,
      questionId: q.id,
      prompt: q.prompt,
      imageId: q.imageId,
      imageAlt: q.imageAlt,
      answerMode: q.answerMode,
      timeLimitResolved,
      regles: q.regles,
      options: q.options,
      acceptedAnswers: q.acceptedAnswers,
      openedAt: null,
      deadlineAt: null,
      closedAt: null,
    });
    expect((await sessions.findById('session-1'))?.questions).toEqual([
      figee(aImage, 30),
      figee(aSaisie, 15),
    ]);
  });
});

describe('ManageSessionUseCase, renommage', () => {
  async function renommer(name: string | null) {
    const { sessions, useCase } = build();
    sessions.add(sessionOf({ status: 'en-cours' }));
    const participant = await sessions.ajouterParticipant({
      sessionId: 'session-1', participantIndex: 1, guestId: 'g-1', displayName: 'Ana',
    });
    await useCase.rename({ sessionId: 'session-1', participantId: participant.id, name });
    return (await sessions.findById('session-1'))?.participants[0]?.name;
  }

  it('renomme un participant avec un nom nettoye de ses blancs', async () => {
    expect(await renommer('  Les Lynx  ')).toBe('Les Lynx');
  });

  it('annule le renommage sur un nom vide ou blanc', async () => {
    expect(await renommer('   ')).toBeNull();
  });

  it('annule le renommage sur null', async () => {
    expect(await renommer(null)).toBeNull();
  });
});

/**
 * Même garde que `RenameTeamUseCase` du loto (#29) : le cloisonnement Prisma
 * borne au LOCATAIRE, pas à la séance. Sans elle, un identifiant suffirait à
 * renommer le participant d'une autre séance, donc d'une autre classe.
 */
describe('ManageSessionUseCase, renommage borne a la seance', () => {
  async function deuxSeances() {
    const { sessions, useCase } = build();
    sessions.add(sessionOf({ id: 'session-1', joinCode: 'AAAA2222', status: 'en-cours' }));
    sessions.add(sessionOf({ id: 'session-2', joinCode: 'BBBB3333', status: 'en-cours' }));
    const ailleurs = await sessions.ajouterParticipant({
      sessionId: 'session-2', participantIndex: 1, guestId: 'g-2', displayName: 'Bea',
    });
    return { sessions, useCase, ailleurs };
  }

  it('refuse le participant d une autre seance, sans le renommer', async () => {
    const { sessions, useCase, ailleurs } = await deuxSeances();

    await expect(
      useCase.rename({ sessionId: 'session-1', participantId: ailleurs.id, name: 'Intrus' }),
    ).rejects.toBeInstanceOf(ParticipantNotFoundError);
    expect((await sessions.findById('session-2'))?.participants[0]?.name).toBeNull();
  });

  it('refuse un participant inconnu au lieu de ne rien faire en silence', async () => {
    const { useCase } = await deuxSeances();

    await expect(
      useCase.rename({ sessionId: 'session-1', participantId: 'inconnu', name: 'X' }),
    ).rejects.toBeInstanceOf(ParticipantNotFoundError);
  });

  it('refuse une seance inconnue', async () => {
    const { useCase, ailleurs } = await deuxSeances();

    await expect(
      useCase.rename({ sessionId: 'inconnue', participantId: ailleurs.id, name: 'X' }),
    ).rejects.toBeInstanceOf(SessionNotFoundError);
  });
});

describe('ManageSessionUseCase, vue de salle', () => {
  const T0 = 1_700_000_000_000;
  const fermee = frozenQuestionOf(1, { openedAt: new Date(T0 - 30_000), closedAt: new Date(T0 - 10_000) });
  const ouverte = frozenQuestionOf(2, { openedAt: new Date(T0), deadlineAt: new Date(T0 + 20_000) });
  const ligne = (sessionQuestionId: string, participantId: string, points: number) => ({
    sessionQuestionId, participantId, points,
  });

  // ⛔ Jamais une soustraction entre deux lectures : une réponse arrivée entre
  // elles ferait BAISSER un score, et désignerait qui vient de répondre juste.
  it('ne compte que les reponses aux questions fermees, que l ouverte ait des reponses ou non', () => {
    const sans = scoresDesQuestionsFermees([fermee, ouverte], [ligne(fermee.id, 'p-1', 500)]);
    const avec = scoresDesQuestionsFermees(
      [fermee, ouverte],
      [ligne(fermee.id, 'p-1', 500), ligne(ouverte.id, 'p-1', 1200)]);

    expect(sans.get('p-1')).toBe(500);
    expect(avec.get('p-1')).toBe(500);
  });

  it('tire les scores des reponses, jamais du score stocke', async () => {
    const sessions = new FakeSessionRepository();
    sessions.add(sessionOf({
      status: 'en-cours',
      questions: [fermee, ouverte],
      participants: [
        { id: 'p-1', participantIndex: 1, name: null, score: 1700, joinedAt: new Date(0), memberNames: ['Ana'] },
        { id: 'p-2', participantIndex: 2, name: null, score: 0, joinedAt: new Date(0), memberNames: ['Bea'] },
      ],
    }));
    const pose = (sessionQuestionId: string, points: number) => sessions.poserReponse({
      sessionQuestionId, participantId: 'p-1', authorGuestId: 'g-1',
      optionId: 'o', value: null, isCorrect: true, elapsedMs: 900, points,
    });
    pose(fermee.id, 500);
    pose(ouverte.id, 1200);

    const vue = await new ManageSessionUseCase(sessions, new FakeQuestionBankRepository(), new FakeRosterRepository())
      .vueDeSalle({ sessionId: 'session-1' });

    expect(vue.session.id).toBe('session-1');
    expect(vue.scoresVisibles.get('p-1')).toBe(500);
    expect(vue.scoresVisibles.get('p-2') ?? 0).toBe(0);
  });

  it('leve SessionNotFoundError sur une seance introuvable', async () => {
    const usecase = new ManageSessionUseCase(new FakeSessionRepository(), new FakeQuestionBankRepository(), new FakeRosterRepository());
    await expect(usecase.vueDeSalle({ sessionId: 'ailleurs' })).rejects.toThrow(SessionNotFoundError);
  });
});

describe('ManageSessionUseCase, séance liée à une classe', () => {
  const none = { kind: 'none' } as const;

  async function withRoster() {
    const banks = new FakeQuestionBankRepository();
    banks.add(bankOf(2));
    const sessions = new FakeSessionRepository();
    const rosters = new FakeRosterRepository();
    const rosterId = (await rosters.create({ name: 'Seconde B', createdBy: 'u-1' })).id;
    return { sessions, rosters, rosterId, useCase: new ManageSessionUseCase(sessions, banks, rosters) };
  }

  it('crée une séance liée à une classe', async () => {
    const { useCase, rosterId } = await withRoster();
    expect((await useCase.create({ ...CREATION, rosterId })).rosterId).toBe(rosterId);
  });

  it('crée une séance sans classe quand on n en donne pas', async () => {
    const { useCase } = await withRoster();
    expect((await useCase.create({ ...CREATION })).rosterId).toBeNull();
  });

  it('refuse une classe inconnue', async () => {
    const { useCase } = await withRoster();
    await expect(useCase.create({ ...CREATION, rosterId: 'roster-unknown' })).rejects.toThrow(RosterNotFoundError);
  });

  it('ne donne aucune classe à la salle d une séance sans classe', async () => {
    const { sessions, useCase } = await withRoster();
    sessions.add(sessionOf({ id: 'session-1' }));
    expect((await useCase.vueDeSalle({ sessionId: 'session-1' })).roster).toBeNull();
  });

  it('donne à la salle chaque élève de la classe, son nom, et s il est pris', async () => {
    const { sessions, rosters, rosterId, useCase } = await withRoster();
    const lucas = await rosters.addStudent(rosterId, { firstName: 'Lucas', lastName: 'M.', nameKey: 'lucas m.', extraTime: none });
    const lea = await rosters.addStudent(rosterId, { firstName: 'Léa', lastName: null, nameKey: 'lea', extraTime: none });
    const zoe = await rosters.addStudent(rosterId, { firstName: 'Zoé', lastName: null, nameKey: 'zoe', extraTime: none });
    sessions.add(sessionOf({
      id: 'session-1',
      rosterId,
      participants: [
        { id: 'p-lucas', participantIndex: 1, name: null, score: 0, joinedAt: new Date(0), memberNames: ['Lucas M.'] },
        { id: 'p-lea', participantIndex: 2, name: null, score: 0, joinedAt: new Date(0), memberNames: [] },
      ],
      seats: [
        { participantId: 'p-lucas', studentId: lucas.id, holderGuestId: 'g-1' },
        { participantId: 'p-lea', studentId: lea.id, holderGuestId: null },
      ],
    }));

    const vue = await useCase.vueDeSalle({ sessionId: 'session-1' });

    expect(vue.roster).toHaveLength(3);
    expect(vue.roster).toEqual(expect.arrayContaining([
      { studentId: lucas.id, display: 'Lucas M.', taken: true },
      { studentId: lea.id, display: 'Léa', taken: false },
      { studentId: zoe.id, display: 'Zoé', taken: false },
    ]));
  });

  it('ne donne à la salle que le nom d un élève, jamais son aménagement', async () => {
    const { sessions, rosters, rosterId, useCase } = await withRoster();
    await rosters.addStudent(rosterId, { firstName: 'Lucas', lastName: null, nameKey: 'lucas', extraTime: { kind: 'one_third' } });
    sessions.add(sessionOf({ id: 'session-1', rosterId }));

    const [seat] = (await useCase.vueDeSalle({ sessionId: 'session-1' })).roster ?? [];

    expect(Object.keys(seat ?? {}).sort()).toEqual(['display', 'studentId', 'taken']);
  });
});

describe('ManageSessionUseCase, plafond d une séance liée', () => {
  /** Relecture du 17/12 : un élève, un participant (L5). Le plafond est celui d'une classe, quoi que dise la requête. */
  it('pose le plafond d une classe sur une séance liée, quel que soit le nombre reçu', async () => {
    const banks = new FakeQuestionBankRepository();
    banks.add(bankOf(2));
    const rosters = new FakeRosterRepository();
    const rosterId = (await rosters.create({ name: 'Seconde B', createdBy: 'u-1' })).id;
    const useCase = new ManageSessionUseCase(new FakeSessionRepository(), banks, rosters);

    const session = await useCase.create({ ...CREATION, maxParticipants: 5, rosterId });

    expect(session.maxParticipants).toBe(ROSTER_MAX_STUDENTS);
  });
});

/** Spec of step 2, E2 and E3: an evaluation is linked to a class, under one timing out of three. */
describe('ManageSessionUseCase, evaluation', () => {
  async function withRoster() {
    const banks = new FakeQuestionBankRepository();
    banks.add(bankOf(0, { questions: [questionOf(1, { timeLimit: 300 }), questionOf(2, { timeLimit: null })] }));
    const sessions = new FakeSessionRepository();
    const rosters = new FakeRosterRepository();
    const rosterId = (await rosters.create({ name: 'Seconde B', createdBy: 'u-1' })).id;
    return { sessions, rosterId, useCase: new ManageSessionUseCase(sessions, banks, rosters) };
  }

  const EVALUATION = { ...CREATION, mode: 'evaluation', defaultTimeLimit: null } as const;

  it('creates an evaluation linked to a class, with its settings and the cap of a class', async () => {
    const { useCase, rosterId } = await withRoster();
    const session = await useCase.create({
      ...EVALUATION, rosterId, evaluationTiming: 'global', globalTimeLimit: 1_800, allowGoBack: true,
    });
    expect(session.evaluation).toEqual({ timing: 'global', globalTimeLimit: 1_800, allowGoBack: true });
    expect(session.maxParticipants).toBe(ROSTER_MAX_STUDENTS);
  });

  it('refuses an evaluation without a class, and evaluation settings on a challenge', async () => {
    const { useCase, rosterId } = await withRoster();
    await expect(useCase.create({ ...EVALUATION, evaluationTiming: 'none' })).rejects.toThrow(InvalidEvaluationSettingsError);
    await expect(useCase.create({ ...CREATION, rosterId, evaluationTiming: 'none' })).rejects.toThrow(InvalidEvaluationSettingsError);
  });

  it('freezes the per-question limits of an evaluation within its own bounds', async () => {
    const { sessions, rosterId, useCase } = await withRoster();
    sessions.add(sessionOf({
      status: 'ouverte', mode: 'evaluation', rosterId, questions: [], defaultTimeLimit: 20,
      evaluation: { timing: 'per_question', globalTimeLimit: null, allowGoBack: false },
    }));
    await useCase.start({ sessionId: 'session-1' });
    expect((await sessions.findById('session-1'))?.questions.map((q) => q.timeLimitResolved)).toEqual([300, 20]);
  });

  it('freezes no limit on a question under a global timing', async () => {
    const { sessions, rosterId, useCase } = await withRoster();
    sessions.add(sessionOf({
      status: 'ouverte', mode: 'evaluation', rosterId, questions: [], defaultTimeLimit: null,
      evaluation: { timing: 'global', globalTimeLimit: 600, allowGoBack: false },
    }));
    await useCase.start({ sessionId: 'session-1' });
    expect((await sessions.findById('session-1'))?.questions.map((q) => q.timeLimitResolved)).toEqual([null, null]);
  });
});
