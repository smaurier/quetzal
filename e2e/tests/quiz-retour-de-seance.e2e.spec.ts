import { test, expect } from '@playwright/test';
import { banqueDeDeuxQuestions, bearer, creerSeance, faireEntrer, ouvrir } from './quiz-outils.js';

/**
 * Le retour de séance, le vrai livrable pour Elda (spec § 9, plan 2 tâche 19).
 *
 * Deux élèves, deux questions. Q1 : Ana juste, Bea fausse. Q2 : personne ne
 * répond. Les nombres sont choisis pour que chaque colonne diffère de sa
 * voisine : une absence comptée comme une erreur, ou l'inverse, se voit.
 */
test('le retour de séance distingue les absences des réponses fausses', async ({ page, browser }) => {
  test.slow();
  const auth = await bearer(page);
  const deckId = await banqueDeDeuxQuestions(page, auth);
  const sessionId = await creerSeance(page, auth, { deckId, mode: 'controle', defaultTimeLimit: null });

  const adresse = await ouvrir(page, sessionId);
  const ana = await faireEntrer(page, browser, adresse, 'Ana');
  const bea = await faireEntrer(page, browser, adresse, 'Bea');

  await page.getByTestId('start').click();
  await page.getByTestId('next').click();
  await ana.eleve.getByTestId('option-1').click();
  await bea.eleve.getByTestId('option-2').click();
  await expect(ana.eleve.getByTestId('answer-result')).toBeVisible();
  await expect(bea.eleve.getByTestId('answer-result')).toBeVisible();
  await page.getByTestId('close').click();

  // Issue #124 : Cleo entre après la fermeture de Q1. Q1 ne la concerne pas.
  const cleo = await faireEntrer(page, browser, adresse, 'Cleo');

  await page.getByTestId('next').click();
  await expect(ana.eleve.getByTestId('play-status')).toHaveText(/2 (sur|of|de) 2/);
  await page.getByTestId('close').click();
  await page.getByTestId('finish').click();

  await page.getByTestId('report-link').click();
  await expect(page).toHaveURL(new RegExp(`/modules/quiz/sessions/${sessionId}/report$`));

  // Rang (en-tête de ligne), puis énoncé, justes, réponses, sans réponse.
  const questions = page.getByTestId('report-questions').locator('tr');
  await expect(questions).toHaveCount(2);
  await expect(questions.nth(0).locator('th')).toHaveText('1');
  await expect(questions.nth(0).locator('td')).toHaveText(['Capitale du Mexique ?', '1', '2', '0']);
  await expect(questions.nth(1).locator('th')).toHaveText('2');
  // Q2 : trois présents, aucune réponse. Q1 : Cleo n'était pas là, 0 absent.
  await expect(questions.nth(1).locator('td')).toHaveText(['Couleur du ciel ?', '0', '0', '3']);

  // Score, justes, fausses, sans réponse ; le nom est l'en-tête de ligne.
  // En contrôle, une bonne réponse vaut un point, sans bonus de vitesse.
  const classement = page.getByTestId('report-classement');
  await expect(classement.locator('tr', { hasText: 'Ana' }).locator('td').nth(0)).toHaveText('1');
  await expect(classement.locator('tr', { hasText: 'Bea' }).locator('td').nth(0)).toHaveText('0');
  await expect(classement.locator('tr', { hasText: 'Ana' }).locator('td').nth(1)).toHaveText('1');
  await expect(classement.locator('tr', { hasText: 'Ana' }).locator('td').nth(2)).toHaveText('0');
  await expect(classement.locator('tr', { hasText: 'Ana' }).locator('td').nth(3)).toHaveText('1');
  await expect(classement.locator('tr', { hasText: 'Bea' }).locator('td').nth(1)).toHaveText('0');
  await expect(classement.locator('tr', { hasText: 'Bea' }).locator('td').nth(2)).toHaveText('1');
  await expect(classement.locator('tr', { hasText: 'Bea' }).locator('td').nth(3)).toHaveText('1');
  // Cleo : une seule question la concerne, Q2, sans réponse. Ni Q1 en absence.
  await expect(classement.locator('tr', { hasText: 'Cleo' }).locator('td')).toHaveText(['0', '0', '0', '1', '1']);
  await expect(classement.locator('tr', { hasText: 'Ana' }).locator('td').nth(4)).toHaveText('2');

  // Et il se retrouve depuis la liste des séances, par un lien qui nomme la séance.
  await page.goto('/modules/quiz');
  await expect(page.locator(`a[href="/modules/quiz/sessions/${sessionId}/report"]`)).toBeVisible();

  await ana.contexte.close();
  await bea.contexte.close();
  await cleo.contexte.close();
});
