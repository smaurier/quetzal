import { describe, it, expect } from 'vitest';
import {
  answerMessageSchema,
  createSessionSchema,
  flagMessageSchema,
  patchQuestionSchema,
  resumeMessageSchema,
  showQuestionMessageSchema,
  guestDisplayNameSchema,
  renameParticipantSchema,
} from './quiz.dto.js';

const DEFI_VALIDE = {
  deckId: 'bank-1',
  mode: 'defi',
  maxParticipants: 30,
  defaultTimeLimit: 20,
  guestLocale: 'fr',
};

/**
 * Chaque borne est celle d'une colonne ou d'une CHECK de `models.prisma` et de
 * la migration `add_quiz_session` : une chaîne trop longue qui passerait ici
 * finirait en erreur Postgres brute (22001), donc en 500.
 */
describe('createSessionSchema', () => {
  it('accepte un defi complet', () => {
    expect(createSessionSchema.safeParse(DEFI_VALIDE).success).toBe(true);
  });

  it('refuse un mode hors de la liste fermee', () => {
    expect(createSessionSchema.safeParse({ ...DEFI_VALIDE, mode: 'course' }).success).toBe(false);
  });

  it('borne maxParticipants a 60, comme la CHECK en base', () => {
    expect(createSessionSchema.safeParse({ ...DEFI_VALIDE, maxParticipants: 60 }).success).toBe(true);
    expect(createSessionSchema.safeParse({ ...DEFI_VALIDE, maxParticipants: 61 }).success).toBe(false);
    expect(createSessionSchema.safeParse({ ...DEFI_VALIDE, maxParticipants: 0 }).success).toBe(false);
  });

  it('borne le delai par defaut aux bornes de la spec, 3 a 120 secondes', () => {
    expect(createSessionSchema.safeParse({ ...DEFI_VALIDE, defaultTimeLimit: 2 }).success).toBe(false);
    expect(createSessionSchema.safeParse({ ...DEFI_VALIDE, defaultTimeLimit: 121 }).success).toBe(false);
  });

  it('refuse un defi sans delai par defaut', () => {
    expect(createSessionSchema.safeParse({ ...DEFI_VALIDE, defaultTimeLimit: null }).success).toBe(false);
  });

  it('accepte un controle sans delai par defaut', () => {
    expect(
      createSessionSchema.safeParse({ ...DEFI_VALIDE, mode: 'controle', defaultTimeLimit: null }).success,
    ).toBe(true);
  });

  it('borne guestLocale a 5 caracteres, VarChar(5)', () => {
    expect(createSessionSchema.safeParse({ ...DEFI_VALIDE, guestLocale: 'es-MX' }).success).toBe(true);
    expect(createSessionSchema.safeParse({ ...DEFI_VALIDE, guestLocale: 'es-MXX' }).success).toBe(false);
  });

  it('refuse un deckId vide', () => {
    expect(createSessionSchema.safeParse({ ...DEFI_VALIDE, deckId: '' }).success).toBe(false);
  });
});

describe('renameParticipantSchema', () => {
  it('accepte 40 caracteres, VarChar(40)', () => {
    expect(renameParticipantSchema.safeParse({ name: 'a'.repeat(40) }).success).toBe(true);
  });

  it('refuse 41 caracteres', () => {
    expect(renameParticipantSchema.safeParse({ name: 'a'.repeat(41) }).success).toBe(false);
  });

  /** Le trim passe avant la borne : des espaces autour ne coûtent rien en base. */
  it('mesure le nom apres trim', () => {
    const parsed = renameParticipantSchema.safeParse({ name: `  ${'a'.repeat(40)}  ` });
    expect(parsed.success && parsed.data.name).toBe('a'.repeat(40));
  });

  /** `null` annule un renommage (issue #29) : c'est une valeur voulue. */
  it('accepte null', () => {
    expect(renameParticipantSchema.safeParse({ name: null }).success).toBe(true);
  });
});

describe('guestDisplayNameSchema', () => {
  it('accepte 32 caracteres, VarChar(32) de Quiz_Member.displayName', () => {
    expect(guestDisplayNameSchema.safeParse('a'.repeat(32)).success).toBe(true);
  });

  it('refuse 33 caracteres', () => {
    expect(guestDisplayNameSchema.safeParse('a'.repeat(33)).success).toBe(false);
  });

  it('refuse un nom fait seulement d espaces', () => {
    expect(guestDisplayNameSchema.safeParse('   ').success).toBe(false);
  });

  it('rend le nom sans ses espaces de bord', () => {
    expect(guestDisplayNameSchema.parse('  Ana  ')).toBe('Ana');
  });
});

describe('answerMessageSchema', () => {
  it('refuse une reponse sans proposition ni saisie, des la frontiere', () => {
    expect(answerMessageSchema.safeParse({ sessionQuestionId: 'sq-1' }).success).toBe(false);
  });

  // D5 : une saisie vide est une réponse FAUSSE, pas une absence de réponse.
  it('accepte une saisie vide, et une proposition seule', () => {
    expect(answerMessageSchema.safeParse({ sessionQuestionId: 'sq-1', value: '' }).success).toBe(true);
    expect(answerMessageSchema.safeParse({ sessionQuestionId: 'sq-1', optionId: 'o-1' }).success).toBe(true);
  });
});

/** Spec of step 2, E3: an evaluation and its timing; the domain judges how they hold together. */
describe('createSessionSchema, evaluation', () => {
  const EVALUATION = {
    deckId: 'bank-1', mode: 'evaluation', maxParticipants: 60, defaultTimeLimit: null, rosterId: 'roster-1',
  };

  it('accepts an evaluation under a global limit, with going back, and no default limit', () => {
    expect(createSessionSchema.safeParse({
      ...EVALUATION, evaluationTiming: 'global', globalTimeLimit: 1_800, allowGoBack: true,
    }).success).toBe(true);
  });

  it('asks a default limit of 5 seconds to 30 minutes when timed per question', () => {
    const perQuestion = { ...EVALUATION, evaluationTiming: 'per_question' };
    expect([5, 1_800].map((s) => createSessionSchema.safeParse({ ...perQuestion, defaultTimeLimit: s }).success)).toEqual([true, true]);
    expect([4, 1_801, null].map((s) => createSessionSchema.safeParse({ ...perQuestion, defaultTimeLimit: s }).success))
      .toEqual([false, false, false]);
  });

  it('bounds the global limit from one minute to four hours, and refuses an unknown timing', () => {
    const global = { ...EVALUATION, evaluationTiming: 'global' };
    expect([60, 14_400].map((s) => createSessionSchema.safeParse({ ...global, globalTimeLimit: s }).success)).toEqual([true, true]);
    expect([59, 14_401].map((s) => createSessionSchema.safeParse({ ...global, globalTimeLimit: s }).success)).toEqual([false, false]);
    expect(createSessionSchema.safeParse({ ...EVALUATION, evaluationTiming: 'free' }).success).toBe(false);
  });
});

/** Spec of step 2, E3: a question may carry up to 30 minutes, for an evaluation. */
describe('patchQuestionSchema', () => {
  it('bounds the question limit from 3 seconds to 30 minutes', () => {
    expect([3, 1_800].map((s) => patchQuestionSchema.safeParse({ timeLimit: s }).success)).toEqual([true, true]);
    expect([2, 1_801].map((s) => patchQuestionSchema.safeParse({ timeLimit: s }).success)).toEqual([false, false]);
  });
});

/** Spec of step 2, § 6: the messages of a copy, each bounded at the boundary. */
describe('the messages of a copy', () => {
  it('names a question to show or to flag, with the flag as a boolean', () => {
    expect(showQuestionMessageSchema.safeParse({ sessionQuestionId: 'sq-1' }).success).toBe(true);
    expect(showQuestionMessageSchema.safeParse({}).success).toBe(false);
    expect(flagMessageSchema.safeParse({ sessionQuestionId: 'sq-1', flagged: true }).success).toBe(true);
    expect(flagMessageSchema.safeParse({ sessionQuestionId: 'sq-1', flagged: 'yes' }).success).toBe(false);
  });

  it('bounds the seat key', () => {
    expect(resumeMessageSchema.safeParse({ seatKey: 'k'.repeat(32) }).success).toBe(true);
    expect(resumeMessageSchema.safeParse({ seatKey: '' }).success).toBe(false);
    expect(resumeMessageSchema.safeParse({ seatKey: 'k'.repeat(65) }).success).toBe(false);
  });
});
