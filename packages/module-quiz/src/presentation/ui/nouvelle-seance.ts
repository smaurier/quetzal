import {
  EVALUATION_QUESTION_TIME_LIMIT_MAX,
  EVALUATION_QUESTION_TIME_LIMIT_MIN,
  GLOBAL_TIME_LIMIT_MAX,
  GLOBAL_TIME_LIMIT_MIN,
  type EvaluationTiming,
} from '../../domain/evaluation-timings.js';
import type { SessionMode } from '../../domain/session-mode.js';
import { TIME_LIMIT_MAX, TIME_LIMIT_MIN } from '../../domain/time-limit.js';

/** La CHECK `Quiz_Session_maxParticipants_check`, mesurée sur le quiz (#82). */
export const PARTICIPANTS_MAX = 60;

/** Spec de l'étape 2, E3 : la durée globale se saisit en minutes, de 1 à 240. */
export const GLOBAL_MINUTES_MIN = GLOBAL_TIME_LIMIT_MIN / 60;
export const GLOBAL_MINUTES_MAX = GLOBAL_TIME_LIMIT_MAX / 60;

export interface SaisieDeSeance {
  mode: SessionMode;
  maxParticipants: string;
  defaultTimeLimit: string;
  /** `''` : aucune classe, chacun tape son nom. */
  rosterId?: string;
  /** Spec de l'étape 2 : les réglages d'une évaluation. */
  evaluationTiming?: EvaluationTiming;
  globalMinutes?: string;
  allowGoBack?: boolean;
}

export type CleNouvelleSeance =
  | 'errorMaxParticipants'
  | 'errorTimeLimitRequired'
  | 'errorTimeLimitRange'
  | 'errorEvaluationNeedsRoster'
  | 'errorGlobalTimeLimitRange'
  | 'errorEvaluationTimeLimitRange';

export type LectureDeSeance =
  | {
      ok: true;
      corps: {
        deckId: string;
        mode: SessionMode;
        maxParticipants: number;
        defaultTimeLimit: number | null;
        rosterId?: string;
        evaluationTiming?: EvaluationTiming;
        globalTimeLimit?: number | null;
        allowGoBack?: boolean;
      };
    }
  | { ok: false; cle: CleNouvelleSeance };

/** Chiffres seuls : `Number` accepterait « 2.5 », « 1e1 » et rendrait 0 pour un blanc. */
function entier(texte: string): number | null {
  const nettoye = texte.trim();
  return /^\d+$/.test(nettoye) ? Number(nettoye) : null;
}

export function lireNouvelleSeance(deckId: string, saisie: SaisieDeSeance): LectureDeSeance {
  if (saisie.mode === 'evaluation') return lireEvaluation(deckId, saisie);
  const lecture = lireSansClasse(deckId, saisie);
  const rosterId = saisie.rosterId?.trim() ?? '';
  if (!lecture.ok || rosterId === '') return lecture;
  return { ok: true, corps: { ...lecture.corps, rosterId } };
}

/** Spec de l'étape 2, E2, E3 et E5 : toujours une classe, un réglage de temps, le retour jamais par question. */
function lireEvaluation(deckId: string, saisie: SaisieDeSeance): LectureDeSeance {
  const rosterId = saisie.rosterId?.trim() ?? '';
  if (rosterId === '') return { ok: false, cle: 'errorEvaluationNeedsRoster' };
  const timing = saisie.evaluationTiming ?? 'none';
  const base = { deckId, mode: 'evaluation' as const, maxParticipants: PARTICIPANTS_MAX, rosterId, evaluationTiming: timing };

  if (timing === 'global') {
    const minutes = entier(saisie.globalMinutes ?? '');
    if (minutes === null || minutes < GLOBAL_MINUTES_MIN || minutes > GLOBAL_MINUTES_MAX) {
      return { ok: false, cle: 'errorGlobalTimeLimitRange' };
    }
    return { ok: true, corps: { ...base, defaultTimeLimit: null, globalTimeLimit: minutes * 60, allowGoBack: saisie.allowGoBack ?? false } };
  }

  if (timing === 'per_question') {
    if (saisie.defaultTimeLimit.trim() === '') return { ok: false, cle: 'errorTimeLimitRequired' };
    const delai = entier(saisie.defaultTimeLimit);
    if (delai === null || delai < EVALUATION_QUESTION_TIME_LIMIT_MIN || delai > EVALUATION_QUESTION_TIME_LIMIT_MAX) {
      return { ok: false, cle: 'errorEvaluationTimeLimitRange' };
    }
    return { ok: true, corps: { ...base, defaultTimeLimit: delai, globalTimeLimit: null, allowGoBack: false } };
  }

  return { ok: true, corps: { ...base, defaultTimeLimit: null, globalTimeLimit: null, allowGoBack: saisie.allowGoBack ?? false } };
}

function lireSansClasse(deckId: string, saisie: SaisieDeSeance): LectureDeSeance {
  // Spec liste de classe, L5 : un élève, un participant. Le plafond est celui d'une classe.
  const linked = (saisie.rosterId?.trim() ?? '') !== '';
  const maxParticipants = linked ? PARTICIPANTS_MAX : entier(saisie.maxParticipants);
  if (maxParticipants === null || maxParticipants < 1 || maxParticipants > PARTICIPANTS_MAX) {
    return { ok: false, cle: 'errorMaxParticipants' };
  }

  if (saisie.mode === 'controle') {
    return { ok: true, corps: { deckId, mode: 'controle', maxParticipants, defaultTimeLimit: null } };
  }

  if (saisie.defaultTimeLimit.trim() === '') return { ok: false, cle: 'errorTimeLimitRequired' };
  const delai = entier(saisie.defaultTimeLimit);
  if (delai === null || delai < TIME_LIMIT_MIN || delai > TIME_LIMIT_MAX) {
    return { ok: false, cle: 'errorTimeLimitRange' };
  }
  return { ok: true, corps: { deckId, mode: 'defi', maxParticipants, defaultTimeLimit: delai } };
}
