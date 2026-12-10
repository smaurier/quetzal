import { test, expect } from '@playwright/test';
import { bearer, json } from './quiz-outils.js';

/**
 * Elda lance une séance depuis une banque, sans toucher à l'API, puis la
 * retrouve dans la liste. Avant ce test, une séance ne se créait que par
 * l'API, et ne se retrouvait que par son adresse.
 *
 * La banque est créée par l'API : c'est la séance qui est l'objet du test.
 */

test('une séance se crée depuis sa banque et se retrouve dans la liste', async ({ page }) => {
  const auth = await bearer(page);
  const nom = `e2e seance ${String(Date.now())}`;
  const banque = await json<{ id: string }>(
    await page.request.post('/api/modules/quiz/banks', { headers: auth, data: { name: nom } }),
    'créer la banque');
  const question = await json<{ id: string }>(
    await page.request.post(`/api/modules/quiz/banks/${banque.id}/questions`, {
      headers: auth,
      data: { prompt: 'Capitale du Mexique ?', answerMode: 'choix' },
    }),
    'ajouter la question');
  await json(
    await page.request.patch(`/api/modules/quiz/banks/${banque.id}/questions/${question.id}`, {
      headers: auth,
      data: {
        options: [
          { rank: 1, label: 'Mexico', imageId: null, isCorrect: true },
          { rank: 2, label: 'Lima', imageId: null, isCorrect: false },
        ],
      },
    }),
    'poser les propositions');

  await page.goto(`/modules/quiz/${banque.id}`);
  const delai = page.getByLabel(/délai par défaut|default time limit|tiempo por defecto/i);

  // ⛔ D6 : le contrôle n'a pas de minuteur, donc le formulaire ne demande
  // aucun délai. Vu présent d'abord, pour que l'absence qui suit prouve quelque chose.
  await expect(delai).toBeVisible();
  await page.getByTestId('mode-controle').check();
  await expect(delai).toHaveCount(0);
  await page.getByTestId('mode-defi').check();

  // Refusé AVANT l'envoi, en disant quel champ corriger.
  await delai.fill('');
  await page.getByTestId('create-session').click();
  await expect(page.getByTestId('create-session-error')).toBeVisible();
  await expect(page).toHaveURL(new RegExp(`/modules/quiz/${banque.id}$`));

  await delai.fill('20');
  await page.getByTestId('create-session').click();
  await page.waitForURL(/\/modules\/quiz\/sessions\/[^/]+$/);
  const sessionId = new URL(page.url()).pathname.split('/').pop() ?? '';
  await expect(page.getByTestId('session-status')).toBeVisible();

  await page.goto('/modules/quiz');
  const ligne = page.getByTestId('quiz-sessions').locator('li', { hasText: nom });
  await expect(ligne).toHaveCount(1);
  await expect(ligne.locator(`a[href="/modules/quiz/sessions/${sessionId}"]`)).toBeVisible();
});
