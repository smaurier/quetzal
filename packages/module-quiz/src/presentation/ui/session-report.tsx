'use client';
import { useEffect, useState } from 'react';
import { useTranslations } from 'next-intl';
import { apiClient } from '@quetzal/core/client';
import { Card } from '@quetzal/ui';
import { lireRapport, type RapportAffiche } from './rapport.js';

/**
 * ⛔ Un `Record<string, string>` et non une forme nommée : le contrat du noyau
 * type tout composant de route `ComponentType<Readonly<Record<string, string>>>`.
 */
type Props = Readonly<Record<string, string>>;

type Chargement = { etat: 'en-cours' } | { etat: 'echec' } | { etat: 'pret'; rapport: RapportAffiche };

export default function SessionReport(props: Props) {
  const sessionId = props['sessionId'];
  const t = useTranslations('module.quiz.session');
  const [chargement, setChargement] = useState<Chargement>({ etat: 'en-cours' });

  useEffect(() => {
    if (sessionId === undefined) return;
    let annule = false;
    void (async () => {
      try {
        const res = await apiClient().apiFetch(`/api/modules/quiz/sessions/${sessionId}/report`);
        const rapport = res.ok ? lireRapport(await res.json()) : null;
        if (!annule) setChargement(rapport === null ? { etat: 'echec' } : { etat: 'pret', rapport });
      } catch {
        if (!annule) setChargement({ etat: 'echec' });
      }
    })();
    return () => {
      annule = true;
    };
  }, [sessionId]);

  if (sessionId === undefined) return null;
  if (chargement.etat === 'en-cours') return <p>{t('reportLoading')}</p>;
  if (chargement.etat === 'echec') {
    return (
      <p role="alert" data-testid="report-error">
        {t('errorGeneric')}
      </p>
    );
  }

  const { rapport } = chargement;

  return (
    <Card className="flex flex-col gap-6 p-6">
      <h1 className="text-2xl font-bold">{t('report')}</h1>
      <p data-testid="report-summary">
        {t('reportSummary', { questions: rapport.questions.length, participants: rapport.participantCount })}
      </p>

      <section aria-labelledby="quiz-rapport-questions" className="flex flex-col gap-2">
        <h2 id="quiz-rapport-questions" className="text-xl font-semibold">
          {t('reportByQuestion')}
        </h2>
        {/* Le tableau défile dans SON conteneur : une page qui défile
            horizontalement est inutilisable au zoom (RGAA 10.11). */}
        <div className="overflow-x-auto">
          <table className="w-full text-left">
            <caption className="sr-only">{t('reportByQuestion')}</caption>
            <thead>
              <tr>
                <th scope="col">{t('reportColRank')}</th>
                <th scope="col">{t('reportColPrompt')}</th>
                <th scope="col">{t('reportColCorrect')}</th>
                <th scope="col">{t('reportColAnswered')}</th>
                <th scope="col">{t('reportColMissing')}</th>
              </tr>
            </thead>
            <tbody data-testid="report-questions">
              {rapport.questions.map((question) => (
                <tr key={question.sessionQuestionId}>
                  <th scope="row">{question.rank}</th>
                  <td>{question.prompt}</td>
                  <td>{question.correctCount}</td>
                  <td>{question.answerCount}</td>
                  <td>{question.missingCount}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      <section aria-labelledby="quiz-rapport-participants" className="flex flex-col gap-2">
        <h2 id="quiz-rapport-participants" className="text-xl font-semibold">
          {t('reportByParticipant')}
        </h2>
        <div className="overflow-x-auto">
          <table className="w-full text-left">
            <caption className="sr-only">{t('reportByParticipant')}</caption>
            <thead>
              <tr>
                <th scope="col">{t('reportColName')}</th>
                <th scope="col">{t('reportColScore')}</th>
                <th scope="col">{t('reportColCorrect')}</th>
                <th scope="col">{t('reportColWrong')}</th>
                {/* ⛔ Une colonne PROPRE pour les absences : les fondre dans
                    « faux » donnerait un diagnostic faux, sur le seul écran
                    qu'Elda regarde après la séance. */}
                <th scope="col">{t('reportColMissing')}</th>
                <th scope="col">{t('reportColQuestions')}</th>
              </tr>
            </thead>
            <tbody data-testid="report-classement">
              {rapport.classement.map((ligne) => (
                <tr key={ligne.participantId}>
                  <th scope="row">{ligne.label}</th>
                  <td>{ligne.score}</td>
                  <td>{ligne.correctCount}</td>
                  <td>{ligne.wrongCount}</td>
                  <td>{ligne.missingCount}</td>
                  <td>{ligne.questionCount}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {/* La règle de #124 dite à Elda : sinon une colonne « Questions » qui
            varie d'un élève à l'autre se lit comme une erreur. */}
        <p className="text-muted-foreground" data-testid="report-presence-note">
          {t('reportPresenceNote')}
        </p>
      </section>
    </Card>
  );
}
