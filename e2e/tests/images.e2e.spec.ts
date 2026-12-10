import { test, expect, type Page } from '@playwright/test';
import { bearer, creerSeance, faireEntrer, json, ouvrir } from './quiz-outils.js';

/**
 * Issue #127 : aucune image de module ne s'affichait dans un navigateur. Une
 * balise `<img>` n'envoie jamais de jeton, et la lecture exigeait le locataire :
 * 401. Aucun e2e ne chargeait d'image, d'où le silence.
 *
 * ⛔ « Présente dans le DOM » ne prouve rien : une `<img>` en 401 y est aussi.
 * Ce qui prouve l'affichage, c'est une image CHARGÉE (`complete` et
 * `naturalWidth > 0`).
 */

/** Un PNG d'un pixel : le contenu n'importe pas, son chargement si. */
const PNG_1PX = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
const ALT = 'Une chaise en bois';

async function imageChargee(page: Page, nom: string): Promise<void> {
  const image = page.getByRole('img', { name: nom });
  await expect(image).toBeVisible();
  await expect
    .poll(() => image.evaluate((el) => el instanceof HTMLImageElement && el.complete && el.naturalWidth > 0))
    .toBe(true);
}

test('l image d une question se charge chez l animatrice et chez l eleve', async ({ page, browser }) => {
  const auth = await bearer(page);
  const api = page.request;
  const banque = await json<{ id: string }>(
    await api.post('/api/modules/quiz/banks', { headers: auth, data: { name: `e2e image ${String(Date.now())}` } }),
    'créer la banque');
  const question = await json<{ id: string }>(
    await api.post(`/api/modules/quiz/banks/${banque.id}/questions`, {
      headers: auth,
      data: { prompt: 'Comment dit-on chaise ?', answerMode: 'choix' },
    }),
    'ajouter la question');
  await json(
    await api.patch(`/api/modules/quiz/banks/${banque.id}/questions/${question.id}`, {
      headers: auth,
      data: {
        options: [
          { rank: 1, label: 'la silla', imageId: null, isCorrect: true },
          { rank: 2, label: 'la mesa', imageId: null, isCorrect: false },
        ],
      },
    }),
    'poser les propositions');
  await json(
    await api.post(`/api/modules/quiz/questions/${question.id}/image`, {
      headers: auth,
      data: { mimeType: 'image/png', data: PNG_1PX, alt: ALT },
    }),
    'téléverser l image');

  const sessionId = await creerSeance(page, auth, { deckId: banque.id, mode: 'controle', defaultTimeLimit: null });
  const { contexte, eleve } = await faireEntrer(page, browser, await ouvrir(page, sessionId), 'Ana');

  await page.getByTestId('start').click();
  await page.getByTestId('next').click();

  await imageChargee(page, ALT);
  await imageChargee(eleve, ALT);

  await contexte.close();
});

/**
 * Issue #137 : le ramassage comparait l'identifiant de ligne aux références,
 * qui sont des empreintes. Supprimer UN jeu de loto effaçait TOUTES les images
 * du locataire, celles du quiz comprises. Le scénario réel, par les vraies
 * routes : une image de quiz doit survivre à la suppression d'un jeu de loto.
 */
test('supprimer un jeu de loto n efface pas l image d une question de quiz', async ({ page }) => {
  const auth = await bearer(page);
  const api = page.request;
  const banque = await json<{ id: string }>(
    await api.post('/api/modules/quiz/banks', { headers: auth, data: { name: `e2e ramassage ${String(Date.now())}` } }),
    'créer la banque');
  const question = await json<{ id: string }>(
    await api.post(`/api/modules/quiz/banks/${banque.id}/questions`, {
      headers: auth,
      data: { prompt: 'Comment dit-on chaise ?', answerMode: 'choix' },
    }),
    'ajouter la question');
  await json(
    await api.patch(`/api/modules/quiz/banks/${banque.id}/questions/${question.id}`, {
      headers: auth,
      data: {
        options: [
          { rank: 1, label: 'la silla', imageId: null, isCorrect: true },
          { rank: 2, label: 'la mesa', imageId: null, isCorrect: false },
        ],
      },
    }),
    'poser les propositions');
  const { imageId } = await json<{ imageId: string }>(
    await api.post(`/api/modules/quiz/questions/${question.id}/image`, {
      headers: auth,
      data: { mimeType: 'image/png', data: PNG_1PX, alt: ALT },
    }),
    'téléverser l image');
  expect((await api.get(`/api/modules/quiz/images/${imageId}`)).status()).toBe(200);

  const jeu = await json<{ id: string }>(
    await api.post('/api/modules/loto/decks', { headers: auth, data: { name: `e2e jeu jetable ${String(Date.now())}` } }),
    'créer un jeu de loto');
  expect((await api.delete(`/api/modules/loto/decks/${jeu.id}`, { headers: auth })).ok()).toBeTruthy();

  expect((await api.get(`/api/modules/quiz/images/${imageId}`)).status(), 'l image du quiz doit survivre').toBe(200);
});
