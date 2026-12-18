'use client';
import { useEffect, useState } from 'react';
import { useTranslations } from 'next-intl';
import { apiClient } from '@quetzal/core/client';
import { Button, Card, Input, Label } from '@quetzal/ui';

interface RosterSummary {
  id: string;
  name: string;
  studentCount: number;
}

export default function RostersPage() {
  const t = useTranslations('module.quiz.rosters');
  const [rosters, setRosters] = useState<RosterSummary[] | null>(null);
  const [name, setName] = useState('');
  const [failed, setFailed] = useState(false);

  async function reload(): Promise<void> {
    const res = await apiClient().apiFetch('/api/modules/quiz/rosters');
    if (!res.ok) {
      setFailed(true);
      return;
    }
    const body = (await res.json()) as { rosters: RosterSummary[] };
    setRosters(body.rosters);
  }

  useEffect(() => {
    void reload();
  }, []);

  async function create(event: React.FormEvent): Promise<void> {
    event.preventDefault();
    if (name.trim() === '') return;
    const res = await apiClient().apiFetch('/api/modules/quiz/rosters', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name }),
    });
    if (!res.ok) {
      setFailed(true);
      return;
    }
    setName('');
    setFailed(false);
    await reload();
  }

  return (
    <Card className="flex flex-col gap-4 p-6">
      <h1 className="text-2xl font-bold">{t('title')}</h1>
      <p>{t('intro')}</p>

      <form onSubmit={(event) => void create(event)} className="flex flex-wrap items-end gap-2">
        <div className="flex flex-col gap-1">
          <Label htmlFor="quiz-new-roster">{t('newName')}</Label>
          <Input id="quiz-new-roster" value={name} maxLength={60} onChange={(event) => setName(event.target.value)} />
        </div>
        <Button type="submit" data-testid="create-roster">
          {t('create')}
        </Button>
      </form>

      <div role="alert">{failed && <p>{t('error.generic')}</p>}</div>

      {rosters !== null && rosters.length === 0 && <p>{t('empty')}</p>}

      <ul className="flex flex-col gap-2" data-testid="quiz-rosters">
        {(rosters ?? []).map((roster) => (
          <li key={roster.id} className="flex flex-wrap items-center justify-between gap-2 rounded border px-4 py-2">
            <span>{roster.name}</span>
            <span>{t('studentCount', { count: roster.studentCount })}</span>
            {/* Le nom dans le lien : « Ouvrir » répété à chaque ligne ne dirait pas laquelle (RGAA 6.1). */}
            <a href={`/modules/quiz/rosters/${roster.id}`}>{t('open', { name: roster.name })}</a>
          </li>
        ))}
      </ul>
    </Card>
  );
}
