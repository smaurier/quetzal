import { test, expect } from '@playwright/test';
import { bearer, creerSeance, faireEntrer, json, ouvrir } from './quiz-outils.js';

/**
 * Issue #89 : une proposition en image, de l'éditeur d'Elda au téléphone de
 * l'élève. Avant, rien ne permettait de mettre une image sur une proposition,
 * ni d'écrire sa description : une proposition en image seule était un bouton
 * vide pour un lecteur d'écran.
 *
 * Décision de Sylvain du 10/12 : description fidèle obligatoire, et un
 * avertissement (pas un refus) quand une proposition n'est qu'une image.
 *
 * ⚠️ Libellés en anglais : c'est la langue du navigateur de test.
 */

const PNG_1PX = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  'base64');

test('une proposition en image se decrit dans l editeur et se nomme chez l eleve', async ({ page, browser }) => {
  test.slow();
  const auth = await bearer(page);
  const banque = await json<{ id: string }>(
    await page.request.post('/api/modules/quiz/banks', { headers: auth, data: { name: `e2e image ${String(Date.now())}` } }),
    'créer la banque');
  const question = await json<{ id: string }>(
    await page.request.post(`/api/modules/quiz/banks/${banque.id}/questions`, {
      headers: auth,
      data: { prompt: 'Comment dit-on table ?', answerMode: 'choix' },
    }),
    'ajouter la question');
  await json(
    await page.request.patch(`/api/modules/quiz/banks/${banque.id}/questions/${question.id}`, {
      headers: auth,
      data: {
        options: [
          { rank: 1, label: 'la silla', imageId: null, isCorrect: false },
          { rank: 2, label: 'la mesa', imageId: null, isCorrect: true },
        ],
      },
    }),
    'poser les propositions');

  await page.goto(`/modules/quiz/${banque.id}`);
  const enregistrer = page.getByRole('button', { name: 'Save', exact: true });
  await expect(enregistrer).toBeEnabled();

  // L'image de la proposition 2, sans description encore : enregistrement refusé, et dit.
  await page.getByTestId('option-image-2').setInputFiles({ name: 'mesa.png', mimeType: 'image/png', buffer: PNG_1PX });
  const description = page.getByLabel('Description of the image of option 2, for those who cannot see it');
  await expect(description).toBeVisible();
  await expect(page.getByText(/Describe every option image/)).toBeVisible();
  await expect(page.getByRole('button', { name: 'Save', exact: true })).toBeDisabled();

  await description.fill('Une table en bois');
  // Le libellé retiré : la proposition n'est plus qu'une image, l'éditeur l'avertit.
  await page.getByLabel('Option 2 of question 1', { exact: true }).fill('');
  await expect(page.getByTestId('image-seule-warning')).toBeVisible();

  const sauvegarde = page.waitForResponse((r) => r.request().method() === 'PATCH' && r.url().includes(`/questions/${question.id}`));
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  expect((await sauvegarde).ok(), 'la route accepte une image de proposition décrite').toBeTruthy();
  await expect(page.getByLabel('Description of the image of option 2, for those who cannot see it')).toHaveValue(
    'Une table en bois');

  const sessionId = await creerSeance(page, auth, { deckId: banque.id, mode: 'controle', defaultTimeLimit: null });
  const { contexte, eleve } = await faireEntrer(page, browser, await ouvrir(page, sessionId), 'Ana');
  await page.getByTestId('start').click();
  await page.getByTestId('next').click();

  // Chez l'élève : le bouton porte le nom de l'image, et l'image est CHARGÉE.
  const option = eleve.getByTestId('option-2');
  await expect(option).toHaveAccessibleName('Une table en bois');
  await expect
    .poll(() =>
      option.locator('img').evaluate((el) => el instanceof HTMLImageElement && el.complete && el.naturalWidth > 0))
    .toBe(true);

  await contexte.close();
});
