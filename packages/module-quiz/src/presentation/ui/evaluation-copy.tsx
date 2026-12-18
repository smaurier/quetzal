'use client';
import { useEffect, useRef, useState } from 'react';
import { useTranslations } from 'next-intl';
import { Button, Input, Label } from '@quetzal/ui';
import {
  JALONS_EVALUATION_SECONDES,
  aRevoir,
  cleDeRefusCopie,
  dureeLisible,
  estDerniere,
  etatFrise,
  gesteAuZero,
  phaseCopie,
  voisines,
} from './copie.js';
import { jalonAtteint, secondesRestantes } from './countdown.js';
import type { CopieEnCours, FriseVue, QuestionVue } from './quiz-socket-state.js';
import type { QuizSocketState } from './use-quiz-socket.js';

type Traduire = (key: string, values?: Record<string, string | number>) => string;

/** A text answer is saved after this pause in typing, and on leaving the field (spec of step 2, E7). */
const TYPING_PAUSE_MS = 1_000;

/**
 * Spec of step 2: the student's copy in an evaluation. Pure helpers decide (`copie.ts`), this only
 * wires them; the live regions stay mounted from one state to the next, only their text changes.
 */
export function EvaluationCopy({ etat }: { etat: QuizSocketState }) {
  const t = useTranslations('module.quiz');
  const phase = phaseCopie(etat);
  const copy = etat.copy;
  const title = useRef<HTMLHeadingElement | null>(null);

  // Relecture du 18/12 : à la clôture, l'élément qui avait le focus disparaît ; le focus va au titre.
  useEffect(() => {
    if (phase === 'closed') title.current?.focus();
  }, [phase]);

  return (
    <div className="mx-auto flex w-full max-w-md flex-col gap-4 p-3">
      <h1 ref={title} tabIndex={-1} className="text-xl font-semibold">{t('copy.title')}</h1>
      {/* Montée d'un état à l'autre, seul son texte change : une zone insérée avec son texte n'est pas
          annoncée par tous les lecteurs d'écran. */}
      <p role="status" data-testid="copy-closed">
        {phase === 'closed' ? t(closedKey(copy)) : ''}
      </p>
      <div role="alert">
        {etat.copyRefusal !== null && <p data-testid="copy-refused">{t(cleDeRefusCopie(etat.copyRefusal))}</p>}
        {etat.refusal !== null && <p data-testid="answer-refused">{t(cleDeRefusCopie(etat.refusal))}</p>}
      </div>
      {phase === 'waiting' && <p data-testid="copy-waiting">{t('copy.waitLaunch')}</p>}
      {phase === 'ready' && <Ready etat={etat} t={t} />}
      {phase === 'writing' && copy !== null && <Writing etat={etat} copy={copy} t={t} />}
    </div>
  );
}

function closedKey(copy: CopieEnCours | null): string {
  if (copy?.closure.kind === 'closed' && copy.closure.reason === 'submitted') return 'copy.closedSubmitted';
  if (copy?.closure.kind === 'closed' && copy.closure.reason === 'expired') return 'copy.closedExpired';
  return 'copy.closedFinished';
}

function Ready({ etat, t }: { etat: QuizSocketState; t: Traduire }) {
  return (
    <section className="flex flex-col gap-4" aria-labelledby="copy-ready">
      <h2 id="copy-ready" className="text-lg font-semibold">{t('copy.readyTitle')}</h2>
      <p>{t('copy.readyBody')}</p>
      <Button className="h-14 w-full text-lg" onClick={etat.commencer} data-testid="copy-start">
        {t('copy.start')}
      </Button>
    </section>
  );
}

function Writing({ etat, copy, t }: { etat: QuizSocketState; copy: CopieEnCours; t: Traduire }) {
  const current = copy.current;
  const [confirm, setConfirm] = useState<'skip' | 'handIn' | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const pending = useRef<(() => void) | null>(null);
  const heading = useRef<HTMLHeadingElement | null>(null);
  const currentId = current?.question.sessionQuestionId ?? null;

  // § 7 : le focus suit la question, que le geste vienne de l'élève ou du zéro.
  useEffect(() => {
    setConfirm(null);
    heading.current?.focus();
  }, [currentId]);

  function flush(): void {
    pending.current?.();
    pending.current = null;
  }

  function atZero(): void {
    flush();
    const gesture = gesteAuZero(copy);
    setNotice(t('copy.timeUp'));
    if (gesture === 'next') etat.suivante(currentId);
    if (gesture === 'submit') etat.rendre();
  }

  function handIn(): void {
    flush();
    etat.rendre();
  }

  const entry = copy.questions.find((candidate) => candidate.current) ?? null;
  const around = voisines(copy);
  const inFlight = etat.copyPending;
  /** A gesture in flight waits for its answer: a second tap must not send it twice. */
  const once = (gesture: () => void) => () => {
    if (!inFlight) gesture();
  };
  const savedHere = etat.saved !== null && etat.saved.sessionQuestionId === currentId;

  return (
    <div className="flex flex-col gap-4">
      {copy.echeanceMs !== null && <EvaluationTimer echeanceMs={copy.echeanceMs} onZero={atZero} t={t} />}
      <Frise copy={copy} t={t} onGo={(id) => { flush(); etat.allerA(id); }} />

      <p role="status" data-testid="copy-status">
        {notice ?? (savedHere ? t(etat.saved?.dansLaGrace === true ? 'copy.savedInGrace' : 'copy.saved') : '')}
      </p>

      {current !== null && entry !== null && (
        <section aria-labelledby="copy-question" className="flex flex-col gap-4">
          <h2 id="copy-question" ref={heading} tabIndex={-1} className="text-lg font-semibold">
            {t('copy.questionOf', { rank: entry.rank, total: copy.questions.length })}
          </h2>
          <Answer
            key={current.question.sessionQuestionId}
            question={current.question}
            answer={current.answer}
            t={t}
            onSave={(message) => {
              setNotice(null);
              etat.repondre(message);
            }}
            pending={pending}
          />
        </section>
      )}

      {confirm === null && current !== null && entry !== null && (
        <div className="flex flex-col gap-3">
          {copy.allowGoBack && (
            <Button
              variant="outline"
              className="h-14 w-full text-lg"
              aria-pressed={entry.flagged}
              aria-disabled={inFlight}
              onClick={once(() => etat.marquer(entry.sessionQuestionId, !entry.flagged))}
              data-testid="copy-flag"
            >
              {t('copy.flag')}
            </Button>
          )}
          <div className="flex gap-3">
            {copy.allowGoBack && around.previous !== null && (
              <Button variant="outline" className="h-14 flex-1 text-lg" aria-disabled={inFlight} onClick={once(() => { flush(); etat.allerA(around.previous ?? ''); })} data-testid="copy-previous">
                {t('copy.previous')}
              </Button>
            )}
            {nextButton(copy, entry, t, inFlight, {
              next: once(() => { flush(); etat.suivante(currentId); }),
              go: (id) => once(() => { flush(); etat.allerA(id); })(),
              skip: () => setConfirm('skip'),
              handIn: () => setConfirm('handIn'),
            }, around.next)}
          </div>
          {copy.allowGoBack && around.next !== null && (
            <Button variant="outline" className="h-14 w-full text-lg" onClick={() => setConfirm('handIn')} data-testid="copy-hand-in-early">
              {t('copy.handIn')}
            </Button>
          )}
        </div>
      )}

      {confirm === 'skip' && (
        <Confirmation
          title={t('copy.skipTitle')}
          body={t('copy.skipBody')}
          confirmLabel={t('copy.skip')}
          cancelLabel={t('copy.cancel')}
          onConfirm={once(() => { setConfirm(null); flush(); etat.suivante(currentId); })}
          onCancel={() => setConfirm(null)}
          testId="copy-skip-confirm"
        />
      )}
      {/* Relecture du 18/12 : une copie ouverte sans question courante garde une issue. */}
      {confirm === null && current === null && (
        <Button className="h-14 w-full text-lg" onClick={() => setConfirm('handIn')} data-testid="copy-hand-in">
          {t('copy.handIn')}
        </Button>
      )}

      {confirm === 'handIn' && (
        <HandInRecap copy={copy} t={t} onGo={(id) => { setConfirm(null); flush(); etat.allerA(id); }} onConfirm={handIn} onCancel={() => setConfirm(null)} />
      )}
    </div>
  );
}

function nextButton(
  copy: CopieEnCours,
  entry: FriseVue,
  t: Traduire,
  pending: boolean,
  actions: { next: () => void; go: (id: string) => void; skip: () => void; handIn: () => void },
  nextId: string | null) {
  if (estDerniere(copy)) {
    return (
      <Button className="h-14 flex-1 text-lg" onClick={actions.handIn} data-testid="copy-hand-in">
        {t('copy.handIn')}
      </Button>
    );
  }
  if (copy.allowGoBack) {
    return (
      <Button className="h-14 flex-1 text-lg" aria-disabled={pending} onClick={() => actions.go(nextId ?? '')} data-testid="copy-next">
        {t('copy.next')}
      </Button>
    );
  }
  return entry.answered ? (
    <Button className="h-14 flex-1 text-lg" aria-disabled={pending} onClick={actions.next} data-testid="copy-next">
      {t('copy.next')}
    </Button>
  ) : (
    <Button className="h-14 flex-1 text-lg" aria-disabled={pending} onClick={actions.skip} data-testid="copy-skip">
      {t('copy.skip')}
    </Button>
  );
}

/** § 7 : une navigation nommée ; chaque case dit son numéro et son état en mots, jamais par la couleur seule. */
function Frise({ copy, t, onGo }: { copy: CopieEnCours; t: Traduire; onGo: (id: string) => void }) {
  return (
    <nav aria-label={t('copy.friseLabel')}>
      <ol className="flex flex-wrap gap-2" data-testid="copy-frise">
        {copy.questions.map((entry) => {
          const label = friseLabel(entry, t);
          return (
            <li key={entry.sessionQuestionId}>
              {copy.allowGoBack ? (
                <Button
                  variant={entry.current ? 'default' : 'outline'}
                  className="h-12 min-w-12"
                  aria-current={entry.current ? 'step' : undefined}
                  aria-label={label}
                  onClick={() => onGo(entry.sessionQuestionId)}
                  data-testid={`frise-${String(entry.rank)}`}
                >
                  {entry.rank}
                </Button>
              ) : (
                <span
                  className="inline-flex h-12 min-w-12 items-center justify-center rounded border px-2"
                  aria-current={entry.current ? 'step' : undefined}
                  aria-label={label}
                  data-testid={`frise-${String(entry.rank)}`}
                >
                  {entry.rank}
                </span>
              )}
            </li>
          );
        })}
      </ol>
    </nav>
  );
}

function friseLabel(entry: FriseVue, t: Traduire): string {
  const base = t('copy.friseEntry', { rank: entry.rank, state: t(`copy.friseState.${etatFrise(entry)}`) });
  return entry.flagged ? t('copy.friseEntryFlagged', { entry: base }) : base;
}

function Answer({
  question,
  answer,
  t,
  onSave,
  pending,
}: {
  question: QuestionVue;
  answer: { optionId: string | null; value: string | null } | null;
  t: Traduire;
  onSave: (message: { sessionQuestionId: string; optionId?: string; value?: string }) => void;
  pending: React.MutableRefObject<(() => void) | null>;
}) {
  const [text, setText] = useState(answer?.value ?? '');
  const [choice, setChoice] = useState(answer?.optionId ?? null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const sentText = useRef(answer?.value ?? '');

  useEffect(() => () => {
    if (timer.current !== null) clearTimeout(timer.current);
  }, []);

  function saveText(value: string): void {
    if (timer.current !== null) clearTimeout(timer.current);
    timer.current = null;
    pending.current = null;
    if (value === sentText.current) return;
    sentText.current = value;
    onSave({ sessionQuestionId: question.sessionQuestionId, value });
  }

  return (
    <div className="flex flex-col gap-4">
      <p className="text-2xl font-semibold" data-testid="copy-prompt">{question.prompt}</p>
      {question.imageId !== null && (
        <img src={`/api/modules/quiz/images/${question.imageId}`} alt={question.imageAlt ?? ''} className="w-full rounded" />
      )}
      {question.answerMode === 'choix' ? (
        <fieldset className="flex flex-col gap-3">
          <legend className="mb-2">{t('copy.answerChoice')}</legend>
          {question.options.map((option) => (
            <label key={option.id} className="flex min-h-16 items-center gap-3 rounded border px-4 py-3 text-lg">
              <input
                type="radio"
                name={`copy-${question.sessionQuestionId}`}
                className="h-6 w-6"
                checked={choice === option.id}
                onChange={() => {
                  setChoice(option.id);
                  onSave({ sessionQuestionId: question.sessionQuestionId, optionId: option.id });
                }}
                aria-label={option.label === null && option.imageAlt === null ? t('play.optionN', { rank: option.rank }) : undefined}
                data-testid={`copy-option-${String(option.rank)}`}
              />
              {option.imageId !== null && (
                <img src={`/api/modules/quiz/images/${option.imageId}`} alt={option.imageAlt ?? ''} className="h-16 w-auto rounded" />
              )}
              {option.label}
            </label>
          ))}
        </fieldset>
      ) : (
        <form
          className="flex flex-col gap-3"
          onSubmit={(event) => {
            event.preventDefault();
            saveText(text);
          }}
        >
          <Label htmlFor="copy-answer">{t('copy.answerTyped')}</Label>
          <Input
            id="copy-answer"
            className="h-14 text-lg"
            maxLength={160}
            autoComplete="off"
            value={text}
            onChange={(event) => {
              const value = event.target.value;
              setText(value);
              if (timer.current !== null) clearTimeout(timer.current);
              pending.current = () => saveText(value);
              timer.current = setTimeout(() => saveText(value), TYPING_PAUSE_MS);
            }}
            onBlur={() => saveText(text)}
            data-testid="copy-text"
          />
          <Button type="submit" variant="outline" className="h-14 w-full text-lg" data-testid="copy-save">
            {t('copy.save')}
          </Button>
        </form>
      )}
    </div>
  );
}

function HandInRecap({
  copy,
  t,
  onGo,
  onConfirm,
  onCancel,
}: {
  copy: CopieEnCours;
  t: Traduire;
  onGo: (id: string) => void;
  onConfirm: () => void;
  onCancel: () => void;
}) {
  const { unanswered, flagged } = aRevoir(copy);
  const rankOf = (id: string): number => copy.questions.find((entry) => entry.sessionQuestionId === id)?.rank ?? 0;
  const list = (ids: readonly string[]) => (
    <ul className="flex flex-wrap gap-2">
      {ids.map((id) => (
        <li key={id}>
          {copy.allowGoBack ? (
            <Button variant="outline" className="h-12" onClick={() => onGo(id)}>
              {t('copy.recapGoTo', { rank: rankOf(id) })}
            </Button>
          ) : (
            <span>{t('copy.recapQuestion', { rank: rankOf(id) })}</span>
          )}
        </li>
      ))}
    </ul>
  );
  return (
    <Confirmation
      title={t('copy.recapTitle')}
      body={t('copy.recapUnanswered', { count: unanswered.length })}
      confirmLabel={t('copy.handIn')}
      cancelLabel={t('copy.backToCopy')}
      onConfirm={onConfirm}
      onCancel={onCancel}
      testId="copy-hand-in-confirm"
    >
      {list(unanswered)}
      {copy.allowGoBack && <p>{t('copy.recapFlagged', { count: flagged.length })}</p>}
      {copy.allowGoBack && list(flagged)}
    </Confirmation>
  );
}

/** Sans `autoFocus` (banni) : le focus va au titre de la confirmation par un effet, à son ouverture. */
function Confirmation({
  title,
  body,
  confirmLabel,
  cancelLabel,
  onConfirm,
  onCancel,
  testId,
  children,
}: {
  title: string;
  body: string;
  confirmLabel: string;
  cancelLabel: string;
  onConfirm: () => void;
  onCancel: () => void;
  testId: string;
  children?: React.ReactNode;
}) {
  const heading = useRef<HTMLHeadingElement | null>(null);
  useEffect(() => {
    heading.current?.focus();
  }, []);
  return (
    <section aria-labelledby={`${testId}-title`} className="flex flex-col gap-3 rounded border p-4" data-testid={testId}>
      <h2 id={`${testId}-title`} ref={heading} tabIndex={-1} className="text-lg font-semibold">{title}</h2>
      <p>{body}</p>
      {children}
      <Button className="h-14 w-full text-lg" onClick={onConfirm} data-testid={`${testId}-yes`}>
        {confirmLabel}
      </Button>
      <Button variant="outline" className="h-14 w-full text-lg" onClick={onCancel} data-testid={`${testId}-no`}>
        {cancelLabel}
      </Button>
    </section>
  );
}

/** § 7 : la durée lisible en minutes, annoncée aux jalons seulement, sans voler le focus. */
function EvaluationTimer({ echeanceMs, onZero, t }: { echeanceMs: number; onZero: () => void; t: Traduire }) {
  const [left, setLeft] = useState<number | null>(null);
  const [milestone, setMilestone] = useState<number | null>(null);
  const previous = useRef<number | null>(null);
  const zero = useRef(onZero);
  useEffect(() => {
    zero.current = onZero;
  }, [onZero]);

  useEffect(() => {
    previous.current = null;
    setMilestone(null);
    let reached = false;
    function beat(): void {
      const value = secondesRestantes(echeanceMs, Date.now());
      const crossed = jalonAtteint(value, previous.current, JALONS_EVALUATION_SECONDES);
      if (crossed !== null) setMilestone(crossed);
      previous.current = value;
      setLeft(value);
      if (value === 0 && !reached) {
        reached = true;
        clearInterval(beating);
        zero.current();
      }
    }
    const beating = setInterval(beat, 250);
    beat();
    return () => clearInterval(beating);
  }, [echeanceMs]);

  if (left === null) return null;
  return (
    <div className="flex flex-col items-center gap-1">
      <p className="text-4xl font-bold tabular-nums" aria-hidden="true" data-testid="copy-timer">
        {dureeLisible(left)}
      </p>
      <p className="sr-only">{t('copy.timeLeft', { duration: dureeLisible(left) })}</p>
      <p role="status" className="sr-only" data-testid="copy-timer-announce">
        {milestone === null ? '' : t('copy.timeLeft', { duration: dureeLisible(milestone) })}
      </p>
    </div>
  );
}
