import { z } from 'zod';
import { ANSWER_MODES } from '../../domain/answer-mode.js';
import {
  EVALUATION_QUESTION_TIME_LIMIT_MAX,
  EVALUATION_QUESTION_TIME_LIMIT_MIN,
  EVALUATION_TIMINGS,
  GLOBAL_TIME_LIMIT_MAX,
  GLOBAL_TIME_LIMIT_MIN,
} from '../../domain/evaluation-timings.js';
import { SESSION_MODES } from '../../domain/session-mode.js';
import { TIME_LIMIT_MAX, TIME_LIMIT_MIN } from '../../domain/time-limit.js';

/** `duplicateOf` absent = banque vierge ; présent = copie de travail. */
export const createBankSchema = z.object({
  name: z.string().trim().min(1).max(120),
  duplicateOf: z.string().min(1).optional(),
});

export const renameBankSchema = z.object({
  name: z.string().trim().min(1).max(120),
});

export const addQuestionSchema = z.object({
  prompt: z.string().trim().min(1).max(400),
  answerMode: z.enum(ANSWER_MODES),
});

const optionSchema = z
  .object({
    rank: z.number().int().min(1).max(4),
    label: z.string().trim().min(1).max(160).nullable(),
    imageId: z.string().min(1).nullable(),
    imageAlt: z.string().trim().min(1).max(200).nullable().optional(),
    isCorrect: z.boolean(),
  })
  // La même règle que la CHECK en base : une proposition sans texte ni image
  // n'a rien à afficher. Refusée ici, elle n'atteint jamais la base.
  .refine((option) => option.label !== null || option.imageId !== null, {
    message: 'une proposition porte un texte, une image, ou les deux',
  })
  // ⛔ #89 : une image sans description est un bouton vide pour un lecteur
  // d'écran (WCAG 1.1.1). Même exigence que l'image d'une question.
  .refine((option) => option.imageId === null || (option.imageAlt ?? null) !== null, {
    message: 'une image de proposition demande une description',
    path: ['imageAlt'],
  });

export const patchQuestionSchema = z.object({
  prompt: z.string().trim().min(1).max(400).optional(),
  imageId: z.string().min(1).nullable().optional(),
  imageAlt: z.string().trim().min(1).max(200).nullable().optional(),
  // Bornes de la spec §3.3, jusqu'aux 30 min d'une évaluation (spec de l'étape 2, E3) : le
  // figement vérifie celles du mode. `null` = hériter du défaut de session.
  timeLimit: z.number().int().min(TIME_LIMIT_MIN).max(EVALUATION_QUESTION_TIME_LIMIT_MAX).nullable().optional(),
  accentsSensibles: z.boolean().optional(),
  casseSensible: z.boolean().optional(),
  options: z.array(optionSchema).min(2).max(4).optional(),
  acceptedAnswers: z.array(z.string().trim().min(1).max(160)).min(1).optional(),
});

export const uploadQuizImageSchema = z.object({
  // Une liste fermée, et non `startsWith('image/')` : `image/svg+xml` porte du
  // script, et serait servi depuis notre origine.
  mimeType: z.enum(['image/webp', 'image/jpeg', 'image/png']),
  /** Contenu encodé en base64, déjà redimensionné par le navigateur. */
  data: z.string().min(1).max(4_000_000),
  // ⛔ Requis, pas facultatif. WCAG 1.1.1 : une image porteuse de sens sans
  // alternative est un mur. Le rendre optionnel ferait que l'oubli devient le
  // défaut, et personne ne reviendrait le corriger.
  alt: z.string().trim().min(1).max(200),
});

/** #89 : l'image d'une proposition, téléversée seule ; sa description vit sur la proposition. */
export const uploadImageSchema = uploadQuizImageSchema.omit({ alt: true });

export const createSessionSchema = z
  .object({
    deckId: z.string().min(1),
    mode: z.enum(SESSION_MODES),
    // Le plafond de la CHECK `Quiz_Session_maxParticipants_check`, mesuré sur
    // le quiz le 10/12 (#82) : voir `guestAccess` dans le manifeste.
    maxParticipants: z.number().int().min(1).max(60),
    defaultTimeLimit: z.number().int().min(TIME_LIMIT_MIN).max(EVALUATION_QUESTION_TIME_LIMIT_MAX).nullable(),
    guestLocale: z.string().min(2).max(5).nullable().optional(),
    rosterId: z.string().min(1).max(64).optional(),
    // Spec de l'étape 2, E3 : le domaine juge comment ils tiennent ensemble (`evaluationSettings`).
    evaluationTiming: z.enum(EVALUATION_TIMINGS).optional(),
    globalTimeLimit: z.number().int().min(GLOBAL_TIME_LIMIT_MIN).max(GLOBAL_TIME_LIMIT_MAX).nullable().optional(),
    allowGoBack: z.boolean().optional(),
  })
  // ⛔ Refusé ICI plutôt qu'au démarrage, quand c'est déjà évitable : une séance
  // de défi sans défaut de session ne pourra démarrer que si CHAQUE question
  // porte son propre délai. Le dire à la création épargne un refus devant la
  // classe, et le refus du démarrage reste, parce que la banque peut changer
  // entre les deux.
  .refine((v) => v.mode !== 'defi' || (v.defaultTimeLimit !== null && v.defaultTimeLimit <= TIME_LIMIT_MAX), {
    message: 'un défi demande un délai par défaut de 3 à 120 secondes',
    path: ['defaultTimeLimit'],
  })
  .refine((v) => v.evaluationTiming !== 'per_question' || (v.defaultTimeLimit !== null
    && v.defaultTimeLimit >= EVALUATION_QUESTION_TIME_LIMIT_MIN), {
    message: 'une évaluation en temps par question demande un délai par défaut de 5 s à 30 min',
    path: ['defaultTimeLimit'],
  });

/** Sans `min(1)` : un nom vide annule le renommage, le cas d'usage le lit `null`. */
export const renameParticipantSchema = z.object({
  name: z.string().trim().max(40).nullable(),
});

/**
 * Le nom affiché d'un invité, tel qu'il finit dans `Quiz_Member.displayName`
 * (`VarChar(32)`). Le jeton invité le borne à 32 SANS trim : la passerelle le
 * repasse ici avant de rejoindre, sinon un nom fait d'espaces entrerait.
 */
export const guestDisplayNameSchema = z.string().trim().min(1).max(32);

/**
 * Le seul message entrant du module. Le participant n'y est PAS : il vient de
 * l'identité du socket, sinon un invité répondrait au nom d'un autre.
 * `sessionQuestionId` est obligatoire : une réponse de grâce pour N serait
 * sinon jugée sur N+1. `value` non nettoyée (la normalisation est au domaine),
 * bornée par `Quiz_Answer.value` (`VarChar(160)`).
 */
export const answerMessageSchema = z
  .object({
    sessionQuestionId: z.string().min(1),
    optionId: z.string().min(1).optional(),
    value: z.string().max(160).optional(),
  })
  // La ligne violerait `Quiz_Answer_option_ou_valeur_check`. Le cas d'usage le
  // refuse aussi : la frontière ne remplace pas la règle, elle l'avance.
  .refine((m) => m.optionId !== undefined || m.value !== undefined, {
    message: 'une proposition ou une saisie',
  });

/** Spec de l'étape 2, E5 : aller à une question, avec le retour seulement. */
export const showQuestionMessageSchema = z.object({
  sessionQuestionId: z.string().min(1).max(64),
});

/** Relecture du 18/12 : la question que l'écran quitte, `null` avant la première. */
export const nextMessageSchema = z.object({
  fromQuestionId: z.string().min(1).max(64).nullable(),
});

/** Spec de l'étape 2, E5 : « à revoir ». */
export const flagMessageSchema = z.object({
  sessionQuestionId: z.string().min(1).max(64),
  flagged: z.boolean(),
});

/** Spec de l'étape 2, E9 : la clé de place, 32 caractères en base64url. */
export const resumeMessageSchema = z.object({
  seatKey: z.string().min(1).max(64),
});

/** Spec liste de classe, L6 : l'élève désigne un élève de la classe, jamais un participant. */
export const claimMessageSchema = z.object({
  studentId: z.string().min(1).max(64),
});

export type CreateBankBody = z.infer<typeof createBankSchema>;
export type RenameBankBody = z.infer<typeof renameBankSchema>;
export type AddQuestionBody = z.infer<typeof addQuestionSchema>;
export type PatchQuestionBody = z.infer<typeof patchQuestionSchema>;
export type UploadQuizImageBody = z.infer<typeof uploadQuizImageSchema>;
export type UploadImageBody = z.infer<typeof uploadImageSchema>;
export type CreateSessionBody = z.infer<typeof createSessionSchema>;
export type RenameParticipantBody = z.infer<typeof renameParticipantSchema>;
