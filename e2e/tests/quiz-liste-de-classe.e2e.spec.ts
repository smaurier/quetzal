import { test, expect, type Browser, type Page } from '@playwright/test';
import { REJOINDRE, banqueDeDeuxQuestions, bearer, ouvrir } from './quiz-outils.js';

/**
 * La liste de classe (#146, étape 1 ; spec 2026-12-17), de bout en bout, par les vrais écrans :
 * Elda crée sa classe et une séance liée, un élève entre par son nom, un second appareil est refusé
 * sur le même nom, Elda le libère, et l'élève le reprend sur le nouvel appareil avec ses réponses.
 *
 * ⚠️ `/api/guest-token` est plafonné à cent jetons par heure : ce fichier en consomme deux.
 */

const PRENOM = /^(prénom|first name|nombre)$/i;
const NOM = /^(nom \(facultatif\)|last name \(optional\)|apellido \(opcional\))$/i;
const JUSTE = /^(juste|correct)/i;

async function creerLaClasse(page: Page, nom: string): Promise<void> {
  await page.goto('/modules/quiz/rosters');
  await page.getByLabel(/nom de la nouvelle classe|new class name|nombre de la nueva clase/i).fill(nom);
  await page.getByTestId('create-roster').click();
  await page.getByRole('link', { name: new RegExp(nom) }).click();

  for (const [prenom, initiale] of [['Lucas', 'M.'], ['Léa', '']] as const) {
    await page.getByLabel(PRENOM).fill(prenom);
    await page.getByLabel(NOM).fill(initiale);
    await page.getByTestId('save-student').click();
    await expect(page.getByTestId('roster-students')).toContainText(prenom);
  }
}

async function entrerSansNom(browser: Browser, adresse: string) {
  const contexte = await browser.newContext();
  const eleve = await contexte.newPage();
  await eleve.goto(adresse);
  await eleve.getByRole('button', { name: REJOINDRE }).click();
  await expect(eleve.getByRole('group', { name: /qui es-tu|who are you|quién eres/i })).toBeVisible();
  return { contexte, eleve };
}

test('liste de classe : entrer par son nom, refus du doublon, libération, retour avec ses réponses', async ({ page, browser }) => {
  test.slow();
  const auth = await bearer(page);
  const deckId = await banqueDeDeuxQuestions(page, auth);
  const nomDeClasse = `Seconde e2e ${String(Date.now())}`;
  await creerLaClasse(page, nomDeClasse);

  // La séance se crée par le formulaire de la banque, classe choisie : le champ du nombre de
  // participants disparaît, une séance liée se joue en solo (L5).
  await page.goto(`/modules/quiz/${deckId}`);
  await page.getByTestId('mode-controle').check();
  await page.getByTestId('session-roster').selectOption({ label: nomDeClasse });
  await expect(page.getByLabel(/participants/i)).toHaveCount(0);
  await page.getByTestId('create-session').click();
  await page.waitForURL(/\/modules\/quiz\/sessions\/[^/]+$/);
  const sessionId = page.url().split('/').at(-1) ?? '';

  const adresse = await ouvrir(page, sessionId);
  expect(new URL(adresse).searchParams.get('roster'), 'le QR d une séance liée porte roster=1').toBe('1');

  // Premier appareil : aucun champ « pseudo », le nom se choisit dans la liste.
  const premier = await entrerSansNom(browser, adresse);
  await premier.eleve.getByLabel('Lucas M.', { exact: true }).check();
  await premier.eleve.getByTestId('claim-name').click();
  await expect(premier.eleve.getByTestId('me')).toContainText('Lucas M.');
  await expect(page.getByTestId('roster-seats')).toContainText(/dans la séance|in the session|en la sesión/i);

  // Second appareil sur le même nom : refusé, à lui seul (L7).
  const second = await entrerSansNom(browser, adresse);
  await second.eleve.getByLabel(/^Lucas M\., /).check();
  await second.eleve.getByTestId('claim-name').click();
  await expect(second.eleve.getByTestId('claim-refused')).toHaveText(/déjà pris|already taken|ya está ocupado/i);

  // Une question jouée et fermée : le point est acquis à Lucas.
  await page.getByTestId('start').click();
  await page.getByTestId('next').click();
  await premier.eleve.getByTestId('option-1').click();
  await expect(premier.eleve.getByTestId('answer-result')).toHaveText(JUSTE);
  await page.getByTestId('close').click();
  await expect(page.getByTestId('question-result')).toBeVisible();

  // Elda libère le nom : l'ancien appareil est prévenu, puis coupé.
  await page.getByRole('button', { name: /libérer le nom de Lucas M\.|release the name of Lucas M\.|liberar el nombre de Lucas M\./i }).click();
  await expect(premier.eleve.getByTestId('seat-released')).toBeVisible();

  // Le second appareil reprend le nom libéré, et retrouve la place de Lucas, son point compris.
  await expect(second.eleve.getByLabel('Lucas M.', { exact: true })).toBeVisible();
  await second.eleve.getByLabel('Lucas M.', { exact: true }).check();
  await second.eleve.getByTestId('claim-name').click();
  await expect(second.eleve.getByTestId('me')).toContainText('Lucas M.');
  await expect(second.eleve.getByTestId('my-score')).toContainText('1');

  await premier.contexte.close();
  await second.contexte.close();
});
