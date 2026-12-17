import type { SessionMode } from '../../domain/session-mode.js';
import { TIME_LIMIT_MAX, TIME_LIMIT_MIN } from '../../domain/time-limit.js';

/** La CHECK `Quiz_Session_maxParticipants_check`, mesurée sur le quiz (#82). */
export const PARTICIPANTS_MAX = 60;

export interface SaisieDeSeance {
  mode: SessionMode;
  maxParticipants: string;
  defaultTimeLimit: string;
  /** `''` : aucune classe, chacun tape son nom. */
  rosterId?: string;
}

export type CleNouvelleSeance = 'errorMaxParticipants' | 'errorTimeLimitRequired' | 'errorTimeLimitRange';

export type LectureDeSeance =
  | {
      ok: true;
      corps: {
        deckId: string;
        mode: SessionMode;
        maxParticipants: number;
        defaultTimeLimit: number | null;
        rosterId?: string;
      };
    }
  | { ok: false; cle: CleNouvelleSeance };

/** Chiffres seuls : `Number` accepterait « 2.5 », « 1e1 » et rendrait 0 pour un blanc. */
function entier(texte: string): number | null {
  const nettoye = texte.trim();
  return /^\d+$/.test(nettoye) ? Number(nettoye) : null;
}

export function lireNouvelleSeance(deckId: string, saisie: SaisieDeSeance): LectureDeSeance {
  const lecture = lireSansClasse(deckId, saisie);
  const rosterId = saisie.rosterId?.trim() ?? '';
  if (!lecture.ok || rosterId === '') return lecture;
  return { ok: true, corps: { ...lecture.corps, rosterId } };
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
