'use client';
import { useEffect, useRef, useState } from 'react';
import { useTranslations } from 'next-intl';
import { apiClient } from '@quetzal/core/client';
import { Button, Input, Label } from '@quetzal/ui';
import {
  EVALUATION_QUESTION_TIME_LIMIT_DEFAULT,
  EVALUATION_QUESTION_TIME_LIMIT_MAX,
  EVALUATION_QUESTION_TIME_LIMIT_MIN,
  EVALUATION_TIMINGS,
  type EvaluationTiming,
} from '../../domain/evaluation-timings.js';
import type { SessionMode } from '../../domain/session-mode.js';
import { TIME_LIMIT_MAX, TIME_LIMIT_MIN } from '../../domain/time-limit.js';
import {
  GLOBAL_MINUTES_MAX,
  GLOBAL_MINUTES_MIN,
  lireNouvelleSeance,
  PARTICIPANTS_MAX,
  type CleNouvelleSeance,
} from './nouvelle-seance.js';

const MODE_LABELS: Readonly<Record<SessionMode, string>> = {
  defi: 'modeDefi',
  controle: 'modeControle',
  evaluation: 'modeEvaluation',
};

const TIMING_LABELS: Readonly<Record<EvaluationTiming, string>> = {
  none: 'timingNone',
  per_question: 'timingPerQuestion',
  global: 'timingGlobal',
};

/**
 * Lancer une séance depuis une banque. La séance FIGE ses questions à son
 * démarrage (D10) : la banque reste modifiable jusque-là.
 */
export function NouvelleSeanceForm({ deckId }: { deckId: string }) {
  const t = useTranslations('module.quiz.session');
  const [mode, setMode] = useState<SessionMode>('defi');
  const [maxParticipants, setMaxParticipants] = useState('30');
  const [defaultTimeLimit, setDefaultTimeLimit] = useState('20');
  const [rosterId, setRosterId] = useState('');
  // Spec de l'étape 2, E3 et E5 : les réglages d'une évaluation, 20 s par défaut par question.
  const [timing, setTiming] = useState<EvaluationTiming>('global');
  const [globalMinutes, setGlobalMinutes] = useState('30');
  const [allowGoBack, setAllowGoBack] = useState(false);
  const [rosters, setRosters] = useState<readonly { id: string; name: string }[]>([]);
  const [rostersFailed, setRostersFailed] = useState(false);
  const [erreur, setErreur] = useState<CleNouvelleSeance | 'errorGeneric' | null>(null);
  const [enVol, setEnVol] = useState(false);
  // Lu au moment de l'appui, pas à celui du rendu : deux appuis dans le même
  // rendu verraient sinon tous deux `false`.
  const enVolMaintenant = useRef(false);

  // Said out loud on failure: a select with only « none » would let Elda create an unlinked session unknowingly.
  useEffect(() => {
    void (async () => {
      try {
        const res = await apiClient().apiFetch('/api/modules/quiz/rosters');
        if (!res.ok) {
          setRostersFailed(true);
          return;
        }
        const body = (await res.json()) as { rosters: { id: string; name: string }[] };
        setRosters(body.rosters);
      } catch {
        setRostersFailed(true);
      }
    })();
  }, []);

  async function creer(event: React.FormEvent): Promise<void> {
    event.preventDefault();
    if (enVolMaintenant.current) return;
    const lecture = lireNouvelleSeance(deckId, {
      mode, maxParticipants, defaultTimeLimit, rosterId, evaluationTiming: timing, globalMinutes, allowGoBack,
    });
    if (!lecture.ok) {
      setErreur(lecture.cle);
      return;
    }
    setErreur(null);
    enVolMaintenant.current = true;
    setEnVol(true);
    let creee = false;
    try {
      const res = await apiClient().apiFetch('/api/modules/quiz/sessions', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(lecture.corps),
      });
      if (!res.ok) {
        setErreur('errorGeneric');
        return;
      }
      const corps: unknown = await res.json();
      if (typeof corps !== 'object' || corps === null || !('id' in corps) || typeof corps.id !== 'string') {
        setErreur('errorGeneric');
        return;
      }
      creee = true;
      window.location.assign(`/modules/quiz/sessions/${corps.id}`);
    } catch {
      setErreur('errorGeneric');
    } finally {
      // ⛔ Jamais après un succès : `assign` ne décharge pas la page tout de
      // suite, et un second appui pendant le chargement créait une seconde
      // séance (mesuré, e2e « second appui »).
      if (!creee) {
        enVolMaintenant.current = false;
        setEnVol(false);
      }
    }
  }

  return (
    <section aria-labelledby="quiz-nouvelle-seance" className="flex flex-col gap-3 rounded border p-4">
      <h2 id="quiz-nouvelle-seance" className="text-xl font-semibold">
        {t('create')}
      </h2>
      <form onSubmit={(event) => void creer(event)} className="flex flex-col gap-4" noValidate>
        <fieldset className="flex flex-col gap-2">
          <legend className="mb-1 font-medium">{t('mode')}</legend>
          {(['defi', 'controle', 'evaluation'] as const).map((valeur) => (
            <label key={valeur} className="flex items-center gap-2">
              <input
                type="radio"
                name="quiz-session-mode"
                value={valeur}
                checked={mode === valeur}
                onChange={() => {
                  setMode(valeur);
                  if (valeur === 'evaluation' && defaultTimeLimit === '') setDefaultTimeLimit(String(EVALUATION_QUESTION_TIME_LIMIT_DEFAULT));
                }}
                data-testid={`mode-${valeur}`}
              />
              {t(MODE_LABELS[valeur])}
            </label>
          ))}
        </fieldset>

        <div className="flex flex-col gap-1">
          <Label htmlFor="quiz-session-roster">{t('rosterLabel')}</Label>
          <select
            id="quiz-session-roster"
            className="h-10 rounded border px-2"
            value={rosterId}
            onChange={(event) => setRosterId(event.target.value)}
            data-testid="session-roster"
            aria-describedby={rostersFailed ? 'quiz-session-roster-failed' : undefined}
          >
            <option value="">{t('rosterNone')}</option>
            {rosters.map((roster) => (
              <option key={roster.id} value={roster.id}>
                {roster.name}
              </option>
            ))}
          </select>
          {rostersFailed && (
            <p id="quiz-session-roster-failed" role="alert" className="text-sm">
              {t('rosterLoadFailed')}
            </p>
          )}
        </div>

        {/* Spec liste de classe, L5 : une séance liée se joue en solo, le plafond est celui d'une classe. */}
        {mode === 'evaluation' && (
          <fieldset className="flex flex-col gap-2">
            <legend className="mb-1 font-medium">{t('timingLegend')}</legend>
            {EVALUATION_TIMINGS.map((valeur) => (
              <label key={valeur} className="flex items-center gap-2">
                <input
                  type="radio"
                  name="quiz-session-timing"
                  value={valeur}
                  checked={timing === valeur}
                  onChange={() => setTiming(valeur)}
                  data-testid={`timing-${valeur}`}
                />
                {t(TIMING_LABELS[valeur])}
              </label>
            ))}
          </fieldset>
        )}

        {mode === 'evaluation' && timing === 'global' && (
          <div className="flex flex-col gap-1">
            <Label htmlFor="quiz-global-minutes">{t('globalTimeLimit')}</Label>
            <Input
              id="quiz-global-minutes"
              type="number"
              inputMode="numeric"
              min={GLOBAL_MINUTES_MIN}
              max={GLOBAL_MINUTES_MAX}
              value={globalMinutes}
              onChange={(event) => setGlobalMinutes(event.target.value)}
              aria-describedby={erreur === 'errorGlobalTimeLimitRange' ? 'quiz-nouvelle-seance-erreur' : undefined}
              data-testid="global-minutes"
            />
          </div>
        )}

        {/* E5 : revenir sur une question dont le temps est écoulé ne donnerait rien, ou du temps gratuit. */}
        {mode === 'evaluation' && timing !== 'per_question' && (
          <label className="flex items-center gap-2">
            <input
              type="checkbox"
              checked={allowGoBack}
              onChange={(event) => setAllowGoBack(event.target.checked)}
              data-testid="allow-go-back"
            />
            {t('allowGoBack')}
          </label>
        )}

        {rosterId === '' && mode !== 'evaluation' && (
          <div className="flex flex-col gap-1">
            <Label htmlFor="quiz-max-participants">{t('maxParticipants')}</Label>
            <Input
              id="quiz-max-participants"
              type="number"
              inputMode="numeric"
              min={1}
              max={PARTICIPANTS_MAX}
              value={maxParticipants}
              onChange={(event) => setMaxParticipants(event.target.value)}
              aria-describedby={erreur === 'errorMaxParticipants' ? 'quiz-nouvelle-seance-erreur' : undefined}
            />
          </div>
        )}

        {/* ⛔ D6 : aucun minuteur en contrôle, donc aucun délai à demander. */}
        {(mode === 'defi' || (mode === 'evaluation' && timing === 'per_question')) && (
          <div className="flex flex-col gap-1">
            <Label htmlFor="quiz-default-time-limit">{t('defaultTimeLimit')}</Label>
            <Input
              id="quiz-default-time-limit"
              type="number"
              inputMode="numeric"
              min={mode === 'evaluation' ? EVALUATION_QUESTION_TIME_LIMIT_MIN : TIME_LIMIT_MIN}
              max={mode === 'evaluation' ? EVALUATION_QUESTION_TIME_LIMIT_MAX : TIME_LIMIT_MAX}
              value={defaultTimeLimit}
              onChange={(event) => setDefaultTimeLimit(event.target.value)}
              aria-describedby={
                erreur === 'errorTimeLimitRequired' || erreur === 'errorTimeLimitRange' || erreur === 'errorEvaluationTimeLimitRange'
                  ? 'quiz-nouvelle-seance-erreur'
                  : undefined
              }
            />
          </div>
        )}

        {erreur !== null && (
          <p id="quiz-nouvelle-seance-erreur" role="alert" className="font-semibold text-destructive" data-testid="create-session-error">
            {t(erreur, {
              min: TIME_LIMIT_MIN,
              max: TIME_LIMIT_MAX,
              participants: PARTICIPANTS_MAX,
              qmin: EVALUATION_QUESTION_TIME_LIMIT_MIN,
              qmax: EVALUATION_QUESTION_TIME_LIMIT_MAX,
              gmin: GLOBAL_MINUTES_MIN,
              gmax: GLOBAL_MINUTES_MAX,
            })}
          </p>
        )}

        <Button type="submit" aria-disabled={enVol} data-testid="create-session">
          {t('create')}
        </Button>
      </form>
    </section>
  );
}
