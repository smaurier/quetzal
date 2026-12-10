import { test, expect } from '@playwright/test';
import { banqueDeDeuxQuestions, bearer, json } from './quiz-outils.js';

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

/**
 * Relecture du 10/12 : après le succès du POST, `window.location.assign` ne
 * décharge pas la page tout de suite, et le formulaire rendait la main dans
 * son `finally`. Un second appui pendant le chargement (réseau ou poste lent)
 * créait une seconde séance, orpheline.
 *
 * La navigation est RETENUE pour ouvrir cette fenêtre à coup sûr. ⚠️ Le
 * second envoi, s'il existe, part après une lecture de jeton : on lui laisse
 * une seconde avant de relâcher, puis on compte les séances de la banque.
 */
test('un second appui pendant la navigation ne crée pas une seconde séance', async ({ page }) => {
  const auth = await bearer(page);
  const deckId = await banqueDeDeuxQuestions(page, auth);
  await page.goto(`/modules/quiz/${deckId}`);

  let relacher: () => void = () => undefined;
  const retenue = new Promise<void>((resolve) => {
    relacher = resolve;
  });
  await page.route(/\/modules\/quiz\/sessions\/[^/]+$/, async (route) => {
    await retenue;
    await route.continue();
  });

  // Le second appui est planifié DANS la page, à la réponse du POST : une fois
  // la navigation lancée, Playwright n'agit plus sur ce document (ni clic ni
  // `evaluate`), alors que le code de la page, lui, tourne encore. Et un doigt
  // ne lit pas `aria-disabled`.
  await page.evaluate(() => {
    const fetchDOrigine = window.fetch.bind(window);
    let rejoue = false;
    window.fetch = async (entree, init) => {
      const reponse = await fetchDOrigine(entree, init);
      const adresse = entree instanceof Request ? entree.url : String(entree);
      if (!rejoue && init?.method === 'POST' && new URL(adresse, location.href).pathname === '/api/modules/quiz/sessions') {
        rejoue = true;
        setTimeout(() => {
          const bouton = document.querySelector('[data-testid="create-session"]');
          if (bouton instanceof HTMLElement) bouton.click();
        }, 100);
      }
      return reponse;
    };
  });
  await page.getByTestId('create-session').click();
  await page.waitForTimeout(1_500);
  relacher();
  await page.waitForURL(/\/modules\/quiz\/sessions\/[^/]+$/);

  const { sessions } = await json<{ sessions: { deckId: string | null }[] }>(
    await page.request.get('/api/modules/quiz/sessions', { headers: auth }),
    'lister les séances');
  expect(sessions.filter((s) => s.deckId === deckId), 'une seule séance pour un appui réussi').toHaveLength(1);
});
