'use client';
import { useEffect, useRef, useState } from 'react';
import { useTranslations } from 'next-intl';
import { apiClient } from '@quetzal/core/client';
import { Button, Input, Label } from '@quetzal/ui';
import type { SessionMode } from '../../domain/session-mode.js';
import { TIME_LIMIT_MAX, TIME_LIMIT_MIN } from '../../domain/time-limit.js';
import { lireNouvelleSeance, PARTICIPANTS_MAX, type CleNouvelleSeance } from './nouvelle-seance.js';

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
    const lecture = lireNouvelleSeance(deckId, { mode, maxParticipants, defaultTimeLimit, rosterId });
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
          {(['defi', 'controle'] as const).map((valeur) => (
            <label key={valeur} className="flex items-center gap-2">
              <input
                type="radio"
                name="quiz-session-mode"
                value={valeur}
                checked={mode === valeur}
                onChange={() => setMode(valeur)}
                data-testid={`mode-${valeur}`}
              />
              {t(valeur === 'defi' ? 'modeDefi' : 'modeControle')}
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
        {rosterId === '' && (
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
        {mode === 'defi' && (
          <div className="flex flex-col gap-1">
            <Label htmlFor="quiz-default-time-limit">{t('defaultTimeLimit')}</Label>
            <Input
              id="quiz-default-time-limit"
              type="number"
              inputMode="numeric"
              min={TIME_LIMIT_MIN}
              max={TIME_LIMIT_MAX}
              value={defaultTimeLimit}
              onChange={(event) => setDefaultTimeLimit(event.target.value)}
              aria-describedby={
                erreur === 'errorTimeLimitRequired' || erreur === 'errorTimeLimitRange'
                  ? 'quiz-nouvelle-seance-erreur'
                  : undefined
              }
            />
          </div>
        )}

        {erreur !== null && (
          <p id="quiz-nouvelle-seance-erreur" role="alert" className="font-semibold text-destructive" data-testid="create-session-error">
            {t(erreur, { min: TIME_LIMIT_MIN, max: TIME_LIMIT_MAX, participants: PARTICIPANTS_MAX })}
          </p>
        )}

        <Button type="submit" aria-disabled={enVol} data-testid="create-session">
          {t('create')}
        </Button>
      </form>
    </section>
  );
}
