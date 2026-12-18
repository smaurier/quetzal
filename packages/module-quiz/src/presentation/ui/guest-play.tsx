'use client';
import { useEffect, useState } from 'react';
import { useLocale, useTranslations } from 'next-intl';
import type { GuestJoinProps } from '@quetzal/core';
import { Button, Card, Input, Label } from '@quetzal/ui';
import { labelDuParticipant } from '../../domain/participant-label.js';
import { sortStudents } from '../../domain/roster-order.js';
import { Countdown } from './countdown.js';
import { EvaluationCopy } from './evaluation-copy.js';
import {
  claimRefusalKey,
  cleDeRefus,
  cleErreurDEntree,
  messageDeChoix,
  messageDeSaisie,
  peutRepondre,
  mustPickName,
  phaseEleve,
  rosterHint,
  type MessageDeReponse,
} from './eleve.js';
import type { FinVue, QuestionEnCours, RosterSeatVue } from './quiz-socket-state.js';
import { useQuizSocket } from './use-quiz-socket.js';

interface RefusalBody {
  // `| undefined` explicite : `exactOptionalPropertyTypes` refuserait sinon la
  // clé présente à undefined que rend `lireRefus` (TS2375).
  error?: string | undefined;
  max?: number | undefined;
}

type Traduire = (key: string, values?: Record<string, string | number>) => string;

/**
 * Spec liste de classe, L8 : dans une séance liée, le jeton ne porte aucun nom d'élève. Le vrai nom
 * vient de la classe, au `claim` ; celui-ci est celui que la passerelle prend déjà par défaut.
 */
const UNNAMED_GUEST = 'Invité';

export default function GuestPlay({ tenantId, moduleSlug, sessionId }: GuestJoinProps) {
  const t = useTranslations('module.quiz');
  const tGuest = useTranslations('guest.join');
  const tButton = useTranslations('common.button');
  const [displayName, setDisplayName] = useState('');
  // Lu après le montage : le rendu serveur n'a pas l'adresse, et l'y lire ferait différer l'hydratation.
  const [linked, setLinked] = useState(false);
  const [guestToken, setGuestToken] = useState<string | undefined>(undefined);

  useEffect(() => {
    setLinked(rosterHint(window.location.search));
  }, []);
  const [tokenError, setTokenError] = useState<string | null>(null);
  const [enVol, setEnVol] = useState(false);

  async function onJoin(event: React.FormEvent): Promise<void> {
    event.preventDefault();
    // ⛔ Chaque jeton porte un invité NEUF : un double appui sur un réseau lent
    // laisserait un participant fantôme dans la liste et le podium.
    if (enVol) return;
    setEnVol(true);
    setTokenError(null);
    try {
      const res = await fetch('/api/guest-token', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ tenantId, moduleSlug, sessionId, displayName: linked ? UNNAMED_GUEST : displayName }),
      });
      if (!res.ok) {
        // Issue #75 : afficher `res.status` montrerait « 409 » à un élève.
        setTokenError(await refusalMessage(res, tGuest));
        return;
      }
      const { token } = (await res.json()) as { token: string };
      setGuestToken(token);
    } catch {
      // Hors ligne, DNS : `fetch` lève au lieu de rendre une réponse.
      setTokenError(tGuest('error.generic'));
    } finally {
      setEnVol(false);
    }
  }

  if (guestToken === undefined) {
    return (
      <Card className="w-full max-w-sm p-6">
        <h1 className="mb-4 text-xl font-semibold">{t('nav.title')}</h1>
        <form onSubmit={(event) => void onJoin(event)} className="space-y-4">
          {linked ? (
            <p>{t('play.enterRoster')}</p>
          ) : (
            <div>
              <Label htmlFor="displayName">{tGuest('display_name')}</Label>
              <Input
                id="displayName"
                required
                maxLength={32}
                value={displayName}
                onChange={(event) => setDisplayName(event.target.value)}
              />
            </div>
          )}
          {tokenError !== null && (
            <p role="alert" data-testid="token-error">
              {tokenError}
            </p>
          )}
          <Button type="submit" className="h-14 w-full text-lg aria-disabled:opacity-50" aria-disabled={enVol}>
            {tButton('join')}
          </Button>
        </form>
      </Card>
    );
  }

  return <Partie sessionId={sessionId} guestToken={guestToken} onRetour={() => setGuestToken(undefined)} />;
}

function Partie({ sessionId, guestToken, onRetour }: { sessionId: string; guestToken: string; onRetour: () => void }) {
  const t = useTranslations('module.quiz.play');
  const tQuiz = useTranslations('module.quiz');
  const etat = useQuizSocket({ sessionId, guestToken });
  const { session, participantId, question, result, refusal, finished, error, repondre, claim, claimRefusal, released } = etat;
  // Par question et non un booléen : une nouvelle question réarme l'écran
  // d'elle-même, sans effet à synchroniser.
  const [envoyePour, setEnvoyePour] = useState<string | null>(null);

  // Un refus d'entrée rend le formulaire : pseudo refusé ou séance pas encore
  // ouverte, l'élève doit pouvoir recommencer sans recharger la page.
  if (error !== null) {
    return (
      <div className="mx-auto flex w-full max-w-sm flex-col gap-4 p-3">
        <p role="alert" data-testid="join-error">
          {t(cleErreurDEntree(error))}
        </p>
        <Button className="h-14 w-full text-lg" onClick={onRetour} data-testid="join-retry">
          {t('retry')}
        </Button>
      </div>
    );
  }
  if (released) {
    return (
      <div className="mx-auto flex w-full max-w-sm flex-col gap-4 p-3">
        <p role="alert" data-testid="seat-released">
          {t('released')}
        </p>
        <Button className="h-14 w-full text-lg" onClick={onRetour} data-testid="join-retry">
          {t('retry')}
        </Button>
      </div>
    );
  }
  // Spec de l'étape 2, E9 : le nom est passé à un appareil rechargé ; celui-ci n'en a plus.
  if (etat.moved) {
    return (
      <div className="mx-auto flex w-full max-w-sm flex-col gap-4 p-3">
        <p role="alert" data-testid="seat-moved">
          {t('moved')}
        </p>
        <Button className="h-14 w-full text-lg" onClick={onRetour} data-testid="join-retry">
          {t('retry')}
        </Button>
      </div>
    );
  }
  if (session === null) return <p>{t('connecting')}</p>;
  if (etat.resuming) return <p role="status" data-testid="resuming">{t('resuming')}</p>;
  if (mustPickName(etat) && session.roster !== null) {
    return <NamePicker roster={session.roster} refusal={claimRefusal} onClaim={claim} />;
  }
  // Spec de l'étape 2 : en évaluation, chaque élève a sa copie, la salle ne pilote rien.
  if (session.mode === 'evaluation') return <EvaluationCopy etat={etat} />;

  const phase = phaseEleve(etat);
  const moi = session.participants.find((p) => p.id === participantId) ?? null;
  const envoye = question !== null && envoyePour === question.sessionQuestionId;
  // #83 : plusieurs élèves sur un même participant forment une équipe.
  const enEquipe = (moi?.memberNames.length ?? 0) > 1;
  const equipeJugee = result !== null;

  function envoyer(message: MessageDeReponse): void {
    if (!peutRepondre(envoye, refusal, equipeJugee)) return;
    setEnvoyePour(message.sessionQuestionId);
    repondre(message);
  }

  const etatAffiche =
    phase === 'question' && question !== null
      ? t('questionOf', { rank: question.rank, total: session.questionCount })
      : t(phase === 'attente' ? 'waiting' : phase === 'fermee' ? 'closed' : 'finished');

  return (
    <div className="mx-auto flex w-full max-w-sm flex-col gap-4 p-3">
      {/* Un titre stable d'un état à l'autre : l'énoncé change à chaque
          question, il ne peut pas porter la structure de la page. */}
      <h1 className="text-xl font-semibold">{tQuiz('nav.title')}</h1>
      {moi !== null && (
        <p className="text-muted-foreground" data-testid="me">
          {enEquipe
            ? t('teamMembers', { names: moi.memberNames.join(', ') })
            : t('playingAs', { label: labelDuParticipant(moi) })}
        </p>
      )}

      {/* ⛔ Les zones vivantes restent MONTÉES d'un état à l'autre, seul leur
          texte change : une zone insérée en même temps que son texte n'est pas
          annoncée par tous les lecteurs d'écran. */}
      <p role="status" className="text-lg font-semibold" data-testid="play-status">
        {etatAffiche}
      </p>

      {phase === 'question' && question !== null && (
        <QuestionEleve
          key={question.sessionQuestionId}
          question={question}
          bloquee={!peutRepondre(envoye, refusal, equipeJugee)}
          envoyer={envoyer}
        />
      )}

      <div role="status">
        {result !== null && (
          <p className="text-2xl font-bold" data-testid="answer-result">
            {result.isCorrect ? t('correct') : t('wrong')}
            {/* Spec § 8 point 1 : la grâce est AFFICHÉE, pas seulement accordée. */}
            {result.dansLaGrace ? ` ${t('inGrace')}` : ''}
          </p>
        )}
        {result === null && refusal === null && envoye && <p data-testid="answer-sent">{t('sent')}</p>}
      </div>

      {/* `data-testid` et pas seulement le rôle : Next pose son annonceur de
          route, un `role="alert"` vide, et `getByRole('alert')` en trouverait
          deux (le test du loto passait quand son message manquait). */}
      <div role="alert">
        {refusal !== null && <p data-testid="answer-refused">{t(cleDeRefus(refusal, enEquipe))}</p>}
      </div>

      {(phase === 'fermee' || phase === 'terminee') && moi !== null && (
        <p className="text-xl" data-testid="my-score">
          {t('yourScore', { score: moi.score })}
        </p>
      )}

      {finished !== null && <Podium fin={finished} participantId={participantId} t={t} />}
    </div>
  );
}

/**
 * Spec liste de classe, L6 et § 7 : des boutons radio natifs dans un `fieldset` (RGAA 11.5 et 11.6),
 * puis une confirmation, pour qu'un appui raté ne prenne pas le nom d'un autre.
 */
function NamePicker({
  roster,
  refusal,
  onClaim,
}: {
  roster: readonly RosterSeatVue[];
  refusal: string | null;
  onClaim: (studentId: string) => void;
}) {
  const t = useTranslations('module.quiz.play');
  const tQuiz = useTranslations('module.quiz');
  const locale = useLocale();
  const [chosen, setChosen] = useState<string | null>(null);
  const [noChoice, setNoChoice] = useState(false);

  return (
    <div className="mx-auto flex w-full max-w-sm flex-col gap-4 p-3">
      <h1 className="text-xl font-semibold">{tQuiz('nav.title')}</h1>
      {roster.length === 0 ? (
        <p role="alert">{t('emptyRoster')}</p>
      ) : (
        <form
          className="flex flex-col gap-4"
          onSubmit={(event) => {
            event.preventDefault();
            setNoChoice(chosen === null);
            if (chosen !== null) onClaim(chosen);
          }}
        >
          <fieldset className="flex flex-col gap-2">
            <legend className="mb-2 text-lg font-semibold">{t('pickName')}</legend>
            {sortStudents(roster, locale).map((seat) => (
              <label key={seat.studentId} className="flex min-h-14 items-center gap-3 rounded border px-4 py-3 text-lg">
                <input
                  type="radio"
                  name="quiz-student"
                  className="h-6 w-6"
                  value={seat.studentId}
                  checked={chosen === seat.studentId}
                  onChange={() => {
                    setChosen(seat.studentId);
                    setNoChoice(false);
                  }}
                  data-testid={`student-${seat.studentId}`}
                />
                {seat.taken ? t('nameTaken', { name: seat.display }) : seat.display}
              </label>
            ))}
          </fieldset>
          {/* Monté vide : une zone insérée avec son texte n'est pas annoncée par tous les lecteurs d'écran. */}
          <div role="alert">
            {noChoice && <p data-testid="claim-no-choice">{t('pickNameFirst')}</p>}
            {!noChoice && refusal !== null && <p data-testid="claim-refused">{t(claimRefusalKey(refusal))}</p>}
          </div>
          <Button type="submit" className="h-14 w-full text-lg aria-disabled:opacity-50" aria-disabled={chosen === null} data-testid="claim-name">
            {t('itsMe')}
          </Button>
        </form>
      )}
    </div>
  );
}

function QuestionEleve({
  question,
  bloquee,
  envoyer,
}: {
  question: QuestionEnCours;
  bloquee: boolean;
  envoyer: (message: MessageDeReponse) => void;
}) {
  const t = useTranslations('module.quiz.play');
  const [saisie, setSaisie] = useState('');

  return (
    <section aria-labelledby="quiz-enonce" className="flex flex-col gap-4">
      {/* Spec § 8 point 5 : le minuteur lit l'échéance FIGÉE de la question ;
          `null` en mode contrôle, donc aucun décompte à l'écran. */}
      <Countdown echeanceMs={question.echeanceMs} />

      <h2 id="quiz-enonce" className="text-2xl font-semibold">
        {question.prompt}
      </h2>

      {question.imageId !== null && (
        <img
          src={`/api/modules/quiz/images/${question.imageId}`}
          alt={question.imageAlt ?? ''}
          className="w-full rounded"
        />
      )}

      {question.answerMode === 'choix' ? (
        <fieldset className="flex flex-col gap-3">
          <legend className="mb-2">{t('answerChoice')}</legend>
          {question.options.map((option) => (
            <Button
              key={option.id}
              // ⛔ Spec § 8 point 3 : cibles HAUTES, pleine largeur, espacées.
              // Viser mal plus un délai serré est une double pénalité. Les
              // tailles viennent de CSS, donc survivent au zoom texte (point 4).
              className="h-auto min-h-20 w-full whitespace-normal py-3 text-lg aria-disabled:opacity-50"
              // `aria-disabled` et non `disabled` : un bouton désactivé perd
              // le focus, qui tomberait sur la page au milieu d'une question.
              aria-disabled={bloquee}
              // Une proposition en image seule sans description n'aurait aucun
              // nom accessible (#89) : son numéro au moins.
              aria-label={option.label === null && option.imageAlt === null ? t('optionN', { rank: option.rank }) : undefined}
              onClick={() => {
                if (!bloquee) envoyer(messageDeChoix(question, option.id));
              }}
              data-testid={`option-${String(option.rank)}`}
            >
              {option.imageId !== null && (
                <img
                  src={`/api/modules/quiz/images/${option.imageId}`}
                  alt={option.imageAlt ?? ''}
                  className="h-16 w-auto rounded"
                />
              )}
              {option.label}
            </Button>
          ))}
        </fieldset>
      ) : (
        <form
          className="flex flex-col gap-3"
          onSubmit={(event) => {
            event.preventDefault();
            const message = messageDeSaisie(question, saisie);
            if (message !== null && !bloquee) envoyer(message);
          }}
        >
          <Label htmlFor="quiz-answer">{t('answerTyped')}</Label>
          <Input
            id="quiz-answer"
            className="h-14 text-lg"
            required
            maxLength={160}
            autoComplete="off"
            value={saisie}
            // `readOnly` et non `disabled`, pour la même raison que les boutons.
            readOnly={bloquee}
            onChange={(event) => setSaisie(event.target.value)}
          />
          <Button
            type="submit"
            className="h-14 w-full text-lg aria-disabled:opacity-50"
            aria-disabled={bloquee}
            data-testid="send-answer"
          >
            {t('send')}
          </Button>
        </form>
      )}
    </section>
  );
}

/**
 * Le classement que reçoit toute la salle : libellés et scores, jamais le
 * détail juste / faux de chacun, qui reste le retour d'Elda (diffuseur).
 */
function Podium({ fin, participantId, t }: { fin: FinVue; participantId: string | null; t: Traduire }) {
  return (
    <section aria-labelledby="quiz-podium-eleve" className="flex flex-col gap-2">
      <h2 id="quiz-podium-eleve" className="text-xl font-semibold">
        {t('podium')}
      </h2>
      <ol className="flex flex-col gap-1 text-lg" data-testid="podium">
        {fin.classement.map((ligne) => (
          <li key={ligne.participantId} className={ligne.participantId === participantId ? 'font-bold' : undefined}>
            {/* « (toi) » en TEXTE : le gras seul ne dit rien à un lecteur d'écran. */}
            {t(ligne.participantId === participantId ? 'podiumLineYou' : 'podiumLine', {
              label: ligne.label,
              score: ligne.score,
            })}
          </li>
        ))}
      </ol>
    </section>
  );
}

/** Lu sans `as` : le corps vient du réseau (CLAUDE.md §14). */
function lireRefus(corps: unknown): RefusalBody {
  if (typeof corps !== 'object' || corps === null) return {};
  return {
    error: 'error' in corps && typeof corps.error === 'string' ? corps.error : undefined,
    max: 'max' in corps && typeof corps.max === 'number' ? corps.max : undefined,
  };
}

/**
 * ⛔ Le repli ne montre JAMAIS le statut : un refus d'infrastructure (un 502,
 * l'instance Render endormie) n'a pas de JSON du tout.
 */
async function refusalMessage(res: Response, t: Traduire): Promise<string> {
  let body: RefusalBody;
  try {
    body = lireRefus(await res.json());
  } catch {
    return t('error.generic');
  }
  switch (body.error) {
    case 'guest_session_full':
      return t('error.session_full', { max: body.max ?? 0 });
    case 'guests_not_allowed':
      return t('error.guests_not_allowed');
    default:
      return t('error.generic');
  }
}
