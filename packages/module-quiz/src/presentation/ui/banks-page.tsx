'use client';
import { useEffect, useState } from 'react';
import { useTranslations } from 'next-intl';
import { apiClient } from '@quetzal/core/client';
import { Button, Card, Input, Label } from '@quetzal/ui';
import type { SessionMode } from '../../domain/session-mode.js';
import type { SessionStatus } from '../../domain/session-status.js';

interface BankSummary {
  id: string;
  name: string;
  isTemplate: boolean;
  questionCount: number;
}

/** Ce que la liste lit d'une séance : la route rend bien plus, rien d'autre ne sert ici. */
interface SessionSummary {
  id: string;
  deckId: string | null;
  mode: SessionMode;
  status: SessionStatus;
  joinCode: string;
  participants: readonly unknown[];
}

/** Exhaustif : un statut ajouté au domaine ne compile pas tant qu'il n'a pas son libellé. */
const CLE_STATUT: Readonly<Record<SessionStatus, string>> = {
  brouillon: 'module.quiz.session.stateDraft',
  ouverte: 'module.quiz.session.stateOpen',
  'en-cours': 'module.quiz.session.stateRunning',
  terminee: 'module.quiz.session.stateFinished',
};

/** Spec de l'étape 2 : un mode court par mode, l'évaluation comprise. */
const MODE_SHORT = {
  defi: 'module.quiz.session.modeShortDefi',
  controle: 'module.quiz.session.modeShortControle',
  evaluation: 'module.quiz.session.modeShortEvaluation',
} as const;

export default function BanksPage() {
  const t = useTranslations();
  const [banks, setBanks] = useState<BankSummary[] | null>(null);
  const [sessions, setSessions] = useState<SessionSummary[] | null>(null);
  const [nom, setNom] = useState('');

  async function recharger(): Promise<void> {
    const res = await apiClient().apiFetch('/api/modules/quiz/banks');
    const corps = (await res.json()) as { banks: BankSummary[] };
    setBanks(corps.banks);
  }

  // Sans cette liste, une séance n'est retrouvable que par son adresse : une
  // fenêtre fermée par erreur pendant le cours, et Elda perd sa séance.
  useEffect(() => {
    void (async () => {
      const res = await apiClient().apiFetch('/api/modules/quiz/sessions');
      if (!res.ok) return;
      const corps = (await res.json()) as { sessions: SessionSummary[] };
      setSessions(corps.sessions);
    })();
  }, []);

  function nomDeBanque(deckId: string | null): string {
    const banque = deckId === null ? undefined : banks?.find((b) => b.id === deckId);
    return banque?.name ?? t('module.quiz.session.bankDeleted');
  }

  useEffect(() => {
    void recharger();
  }, []);

  async function creer(): Promise<void> {
    if (nom.trim() === '') return;
    await apiClient().apiFetch('/api/modules/quiz/banks', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: nom }),
    });
    setNom('');
    await recharger();
  }

  return (
    <Card className="flex flex-col gap-4 p-6">
      <h1 className="text-2xl font-bold">{t('module.quiz.banks.title')}</h1>
      <a href="/modules/quiz/rosters" className="self-start">
        {t('module.quiz.rosters.manage')}
      </a>

      <div className="flex items-end gap-2">
        <div className="flex flex-col gap-1">
          <Label htmlFor="quiz-new-bank">{t('module.quiz.banks.newName')}</Label>
          <Input
            id="quiz-new-bank"
            value={nom}
            maxLength={120}
            onChange={(event) => setNom(event.target.value)}
          />
        </div>
        <Button onClick={() => void creer()}>{t('module.quiz.banks.create')}</Button>
      </div>

      {banks !== null && banks.length === 0 && <p>{t('module.quiz.banks.empty')}</p>}

      <ul className="flex flex-col gap-2" data-testid="quiz-banks">
        {(banks ?? []).map((bank) => (
          <li key={bank.id} className="flex items-center justify-between rounded border px-4 py-2">
            <span>{bank.name}</span>
            <span>{t('module.quiz.banks.questionCount', { count: bank.questionCount })}</span>
            <a href={`/modules/quiz/${bank.id}`} aria-label={t('module.quiz.banks.open', { name: bank.name })}>
              {t('module.quiz.banks.open', { name: bank.name })}
            </a>
          </li>
        ))}
      </ul>

      <section aria-labelledby="quiz-seances" className="flex flex-col gap-2">
        <h2 id="quiz-seances" className="text-xl font-semibold">
          {t('module.quiz.session.listTitle')}
        </h2>
        {sessions !== null && sessions.length === 0 && <p>{t('module.quiz.session.listEmpty')}</p>}
        <ul className="flex flex-col gap-2" data-testid="quiz-sessions">
          {(sessions ?? []).map((session) => (
            <li key={session.id} className="flex flex-wrap items-center justify-between gap-2 rounded border px-4 py-2">
              <span>
                {t('module.quiz.session.listItem', {
                  bank: nomDeBanque(session.deckId),
                  mode: t(MODE_SHORT[session.mode]),
                  status: t(CLE_STATUT[session.status]),
                  count: session.participants.length,
                })}
              </span>
              <a href={`/modules/quiz/sessions/${session.id}`}>
                {t('module.quiz.session.openSession', { code: session.joinCode })}
              </a>
              {/* Le code dans le libellé : « Voir le retour » répété à chaque
                  ligne ne dirait pas lequel hors de son contexte (RGAA 6.1). */}
              {session.status === 'terminee' && (
                <a href={`/modules/quiz/sessions/${session.id}/report`}>
                  {t('module.quiz.session.reportLinkFor', { code: session.joinCode })}
                </a>
              )}
            </li>
          ))}
        </ul>
      </section>
    </Card>
  );
}
