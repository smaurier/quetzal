'use client';
import { useEffect, useRef, useState } from 'react';
import { useLocale, useTranslations } from 'next-intl';
import { apiClient } from '@quetzal/core/client';
import { Button, Card, Input, Label } from '@quetzal/ui';
import { CUSTOM_EXTRA_TIME_MAX, CUSTOM_EXTRA_TIME_MIN, EXTRA_TIME_KINDS, type ExtraTime, type ExtraTimeKind } from '../../domain/extra-time-kinds.js';
import { sortStudents } from '../../domain/roster-order.js';
import { extraTimeDisplay, rosterErrorKey, studentBody, type RosterErrorKey, type StudentForm } from './roster-form.js';

interface StudentEntry {
  id: string;
  firstName: string;
  lastName: string | null;
  display: string;
  extraTime: ExtraTime;
  participationCount: number;
}

interface Roster {
  id: string;
  name: string;
  students: StudentEntry[];
}

type PendingDeletion = { kind: 'student'; student: StudentEntry } | { kind: 'roster' } | null;

/** Typed as `Readonly<Record<string, string>>` by the platform: the captured `:rosterId` is read by index. */
type Props = Readonly<Record<string, string>>;

const EMPTY_FORM: StudentForm = { firstName: '', lastName: '', extraTimeKind: 'none', extraTimePercent: '' };

const EXTRA_TIME_OPTION_KEY: Readonly<Record<ExtraTimeKind, string>> = {
  none: 'extraTimeNone',
  one_third: 'extraTimeOneThird',
  custom: 'extraTimeCustom',
};

async function readBody(res: Response): Promise<unknown> {
  try {
    return await res.json();
  } catch {
    return null;
  }
}

function formOf(student: StudentEntry): StudentForm {
  return {
    firstName: student.firstName,
    lastName: student.lastName ?? '',
    extraTimeKind: student.extraTime.kind,
    extraTimePercent: student.extraTime.kind === 'custom' ? String(student.extraTime.percent) : '',
  };
}

export default function RosterEditor(props: Props) {
  const rosterId = props['rosterId'];
  const t = useTranslations('module.quiz.rosters');
  const locale = useLocale();
  const [roster, setRoster] = useState<Roster | null>(null);
  const [loadFailure, setLoadFailure] = useState<'error.notFound' | 'error.generic' | null>(null);
  const [nameSaved, setNameSaved] = useState(false);
  const confirmRef = useRef<HTMLParagraphElement>(null);
  const firstNameRef = useRef<HTMLInputElement>(null);
  const [nameDraft, setNameDraft] = useState('');
  const [form, setForm] = useState<StudentForm>(EMPTY_FORM);
  const [editing, setEditing] = useState<StudentEntry | null>(null);
  const [error, setError] = useState<RosterErrorKey | null>(null);
  const [pending, setPending] = useState<PendingDeletion>(null);

  async function reload(): Promise<void> {
    if (rosterId === undefined) return;
    const res = await apiClient().apiFetch(`/api/modules/quiz/rosters/${rosterId}`);
    if (!res.ok) {
      setLoadFailure(res.status === 404 ? 'error.notFound' : 'error.generic');
      return;
    }
    const body = (await res.json()) as Roster;
    setRoster(body);
    setNameDraft(body.name);
  }

  useEffect(() => {
    void reload();
  }, [rosterId]);

  // Moved after the gesture, never on load: the repository bans `autoFocus`, not a focus the user asked for.
  useEffect(() => {
    if (pending !== null) confirmRef.current?.focus();
  }, [pending]);

  useEffect(() => {
    if (editing !== null) firstNameRef.current?.focus();
  }, [editing]);

  async function send(path: string, method: string, body?: unknown): Promise<boolean> {
    const res = await apiClient().apiFetch(path, {
      method,
      headers: { 'Content-Type': 'application/json' },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    if (!res.ok) {
      setError(rosterErrorKey(await readBody(res)));
      return false;
    }
    setError(null);
    return true;
  }

  async function saveName(event: React.FormEvent): Promise<void> {
    event.preventDefault();
    if (rosterId === undefined || nameDraft.trim() === '') return;
    setNameSaved(false);
    if (await send(`/api/modules/quiz/rosters/${rosterId}`, 'PATCH', { name: nameDraft })) {
      setNameSaved(true);
      await reload();
    }
  }

  async function submitStudent(event: React.FormEvent): Promise<void> {
    event.preventDefault();
    if (rosterId === undefined) return;
    const reading = studentBody(form);
    if (!reading.ok) {
      setError(reading.key);
      return;
    }
    const saved =
      editing === null
        ? await send(`/api/modules/quiz/rosters/${rosterId}/students`, 'POST', reading.body)
        : await send(`/api/modules/quiz/rosters/${rosterId}/students/${editing.id}`, 'PATCH', reading.body);
    if (!saved) return;
    setForm(EMPTY_FORM);
    setEditing(null);
    await reload();
  }

  async function confirmDeletion(): Promise<void> {
    if (rosterId === undefined || pending === null) return;
    if (pending.kind === 'roster') {
      if (await send(`/api/modules/quiz/rosters/${rosterId}`, 'DELETE')) window.location.assign('/modules/quiz/rosters');
      return;
    }
    if (await send(`/api/modules/quiz/rosters/${rosterId}/students/${pending.student.id}`, 'DELETE')) {
      setPending(null);
      await reload();
    }
  }

  if (loadFailure !== null) return <p role="alert">{t(loadFailure)}</p>;
  if (roster === null) return null;

  const errorId = 'quiz-roster-error';

  return (
    <Card className="flex flex-col gap-6 p-6">
      <a href="/modules/quiz/rosters">{t('back')}</a>
      <h1 className="text-2xl font-bold">{roster.name}</h1>
      <p>{t('intro')}</p>

      <form onSubmit={(event) => void saveName(event)} className="flex flex-wrap items-end gap-2">
        <div className="flex flex-col gap-1">
          <Label htmlFor="quiz-roster-name">{t('rename')}</Label>
          <Input id="quiz-roster-name" value={nameDraft} maxLength={60} onChange={(event) => setNameDraft(event.target.value)} />
        </div>
        <Button type="submit">{t('saveName')}</Button>
        <p role="status" className="w-full">
          {nameSaved ? t('nameSaved') : ''}
        </p>
      </form>

      <section aria-labelledby="quiz-roster-students" className="flex flex-col gap-3">
        <h2 id="quiz-roster-students" className="text-xl font-semibold">
          {t('studentsHeading')}
        </h2>
        {roster.students.length === 0 && <p>{t('noStudents')}</p>}
        <ul className="flex flex-col gap-2" data-testid="roster-students">
          {sortStudents(roster.students, locale).map((student) => {
            const shown = extraTimeDisplay(student.extraTime);
            return (
              <li key={student.id} className="flex flex-wrap items-center gap-3 rounded border px-4 py-2">
                <span className="font-semibold">{student.display}</span>
                <span>{t(shown.key, shown.values)}</span>
                {/* Le nom de l'élève dans chaque bouton : « Modifier » répété ne dit pas lequel (RGAA 6.1). */}
                <Button
                  type="button"
                  variant="secondary"
                  onClick={() => {
                    setEditing(student);
                    setForm(formOf(student));
                    setError(null);
                  }}
                >
                  {t('editStudent', { name: student.display })}
                </Button>
                <Button type="button" variant="secondary" onClick={() => setPending({ kind: 'student', student })}>
                  {t('deleteStudent', { name: student.display })}
                </Button>
              </li>
            );
          })}
        </ul>
      </section>

      {pending !== null && (
        <section aria-labelledby="quiz-roster-confirm" className="flex flex-col gap-2 rounded border p-4">
          <p id="quiz-roster-confirm" ref={confirmRef} tabIndex={-1} className="font-semibold">
            {pending.kind === 'roster'
              ? t('confirmDeleteRoster', {
                  name: roster.name,
                  count: roster.students.reduce((total, student) => total + student.participationCount, 0),
                })
              : t('confirmDeleteStudent', { name: pending.student.display, count: pending.student.participationCount })}
          </p>
          <div className="flex flex-wrap gap-2">
            <Button type="button" onClick={() => void confirmDeletion()} data-testid="confirm-deletion">
              {t('confirmDelete')}
            </Button>
            <Button type="button" variant="secondary" onClick={() => setPending(null)}>
              {t('cancel')}
            </Button>
          </div>
        </section>
      )}

      <section aria-labelledby="quiz-roster-form" className="flex flex-col gap-3 rounded border p-4">
        <h2 id="quiz-roster-form" className="text-xl font-semibold">
          {editing === null ? t('addHeading') : t('editHeading', { name: editing.display })}
        </h2>
        <form onSubmit={(event) => void submitStudent(event)} className="flex flex-col gap-4" noValidate>
          <div className="flex flex-col gap-1">
            <Label htmlFor="quiz-student-first-name">{t('firstName')}</Label>
            <Input
              id="quiz-student-first-name"
              ref={firstNameRef}
              required
              maxLength={32}
              autoComplete="off"
              value={form.firstName}
              onChange={(event) => setForm({ ...form, firstName: event.target.value })}
              aria-describedby={error === 'error.invalidName' || error === 'error.nameTaken' ? errorId : undefined}
            />
          </div>
          <div className="flex flex-col gap-1">
            <Label htmlFor="quiz-student-last-name">{t('lastName')}</Label>
            <Input
              id="quiz-student-last-name"
              maxLength={32}
              autoComplete="off"
              value={form.lastName}
              onChange={(event) => setForm({ ...form, lastName: event.target.value })}
              aria-describedby="quiz-student-last-name-hint"
            />
            <p id="quiz-student-last-name-hint" className="text-sm text-muted-foreground">
              {t('lastNameHint')}
            </p>
          </div>
          <fieldset className="flex flex-col gap-2">
            <legend className="mb-1 font-medium">{t('extraTime')}</legend>
            {EXTRA_TIME_KINDS.map((kind) => (
              <label key={kind} className="flex items-center gap-2">
                <input
                  type="radio"
                  name="quiz-student-extra-time"
                  value={kind}
                  checked={form.extraTimeKind === kind}
                  onChange={() => setForm({ ...form, extraTimeKind: kind })}
                />
                {t(EXTRA_TIME_OPTION_KEY[kind])}
              </label>
            ))}
          </fieldset>
          {form.extraTimeKind === 'custom' && (
            <div className="flex flex-col gap-1">
              <Label htmlFor="quiz-student-extra-percent">{t('extraTimePercent')}</Label>
              <Input
                id="quiz-student-extra-percent"
                type="number"
                inputMode="numeric"
                min={CUSTOM_EXTRA_TIME_MIN}
                max={CUSTOM_EXTRA_TIME_MAX}
                value={form.extraTimePercent}
                onChange={(event) => setForm({ ...form, extraTimePercent: event.target.value })}
                aria-describedby={error === 'error.invalidExtraTime' ? errorId : undefined}
              />
            </div>
          )}

          <div role="alert">
            {error !== null && (
              <p id={errorId} className="font-semibold text-destructive" data-testid="roster-error">
                {t(error)}
              </p>
            )}
          </div>

          <div className="flex flex-wrap gap-2">
            <Button type="submit" data-testid="save-student">
              {editing === null ? t('addStudent') : t('saveStudent')}
            </Button>
            {editing !== null && (
              <Button
                type="button"
                variant="secondary"
                onClick={() => {
                  setEditing(null);
                  setForm(EMPTY_FORM);
                  setError(null);
                }}
              >
                {t('cancel')}
              </Button>
            )}
          </div>
        </form>
      </section>

      <Button type="button" variant="secondary" className="self-start" onClick={() => setPending({ kind: 'roster' })}>
        {t('deleteRoster', { name: roster.name })}
      </Button>
    </Card>
  );
}
