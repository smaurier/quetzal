import { test, expect, type Browser, type Page } from '@playwright/test';
import { REJOINDRE, banqueDeDeuxQuestions, bearer, ouvrir } from './quiz-outils.js';

/**
 * Le passage d'une évaluation (#146, étape 2 ; spec 2026-12-18, § 8), de bout en bout, par les
 * vrais écrans : une classe avec un élève en tiers-temps, une évaluation en temps global avec
 * retour, deux élèves. L'un répond, marque, revient et rend sa copie ; l'autre recharge en cours de
 * route et reprend sur la même question, chrono en marche. Elda termine. Aucun élève ne voit un
 * résultat.
 *
 * ⚠️ `/api/guest-token` est plafonné à cent jetons par heure : ce fichier en consomme trois.
 */

const PRENOM = /^(prénom|first name|nombre)$/i;
const NOM = /^(nom \(facultatif\)|last name \(optional\)|apellido \(opcional\))$/i;
const TIERS_TEMPS = /^(tiers-temps|one third extra|un tercio más)$/i;
const ENREGISTREE = /enregistrée|saved|guardada/i;
const RENDUE = /rendue|handed in|entregado/i;
const TERMINEE = /terminé l.évaluation|ended the evaluation|terminó la evaluación/i;

async function creerLaClasse(page: Page, nom: string): Promise<void> {
  await page.goto('/modules/quiz/rosters');
  await page.getByLabel(/nom de la nouvelle classe|new class name|nombre de la nueva clase/i).fill(nom);
  await page.getByTestId('create-roster').click();
  await page.getByRole('link', { name: new RegExp(nom) }).click();

  for (const [prenom, initiale, tiersTemps] of [['Lucas', 'M.', true], ['Léa', '', false]] as const) {
    await page.getByLabel(PRENOM).fill(prenom);
    await page.getByLabel(NOM).fill(initiale);
    if (tiersTemps) await page.getByLabel(TIERS_TEMPS).check();
    await page.getByTestId('save-student').click();
    await expect(page.getByTestId('roster-students')).toContainText(prenom);
  }
}

async function entrerParSonNom(browser: Browser, adresse: string, nom: string) {
  const contexte = await browser.newContext();
  const eleve = await contexte.newPage();
  await eleve.goto(adresse);
  await eleve.getByRole('button', { name: REJOINDRE }).click();
  await eleve.getByLabel(nom, { exact: true }).check();
  await eleve.getByTestId('claim-name').click();
  return { contexte, eleve };
}

async function aucunResultat(eleve: Page): Promise<void> {
  await expect(eleve.getByTestId('answer-result')).toHaveCount(0);
  await expect(eleve.getByTestId('my-score')).toHaveCount(0);
  await expect(eleve.getByTestId('podium')).toHaveCount(0);
}

test('évaluation : chacun à son rythme, tiers-temps, retour, reprise après rechargement, résultats cachés', async ({ page, browser }) => {
  test.slow();
  const auth = await bearer(page);
  const deckId = await banqueDeDeuxQuestions(page, auth);
  const nomDeClasse = `Terminale e2e ${String(Date.now())}`;
  await creerLaClasse(page, nomDeClasse);

  // L'évaluation se crée par le formulaire de la banque : dix minutes pour toute l'épreuve, avec retour.
  await page.goto(`/modules/quiz/${deckId}`);
  await page.getByTestId('mode-evaluation').check();
  await page.getByTestId('session-roster').selectOption({ label: nomDeClasse });
  await page.getByTestId('timing-global').check();
  await page.getByTestId('global-minutes').fill('10');
  await page.getByTestId('allow-go-back').check();
  await page.getByTestId('create-session').click();
  await page.waitForURL(/\/modules\/quiz\/sessions\/[^/]+$/);
  const sessionId = page.url().split('/').at(-1) ?? '';

  const adresse = await ouvrir(page, sessionId);
  await page.getByTestId('start').click();
  // E13 : en évaluation, l'enseignante n'ouvre aucune question.
  await expect(page.getByTestId('next')).toHaveCount(0);

  // Lucas, en tiers-temps : 10 min × 4/3 = 13 min 20.
  const lucas = await entrerParSonNom(browser, adresse, 'Lucas M.');
  await lucas.eleve.getByTestId('copy-start').click();
  await expect(lucas.eleve.getByTestId('copy-prompt')).toHaveText('Capitale du Mexique ?');
  await expect(lucas.eleve.getByTestId('copy-timer')).toHaveText(/^13:[12]\d$/);

  await lucas.eleve.getByTestId('copy-option-1').check();
  await expect(lucas.eleve.getByTestId('copy-status')).toHaveText(ENREGISTREE);
  await lucas.eleve.getByTestId('copy-flag').click();
  await expect(lucas.eleve.getByTestId('copy-flag')).toHaveAttribute('aria-pressed', 'true');
  await lucas.eleve.getByTestId('copy-next').click();
  await expect(lucas.eleve.getByTestId('copy-prompt')).toHaveText('Couleur du ciel ?');
  await lucas.eleve.getByTestId('copy-text').fill('bleu');
  await lucas.eleve.getByTestId('copy-save').click();
  await expect(lucas.eleve.getByTestId('copy-status')).toHaveText(ENREGISTREE);

  // Revenir par la frise sur la question marquée : la réponse enregistrée est là.
  await expect(lucas.eleve.getByTestId('frise-1')).toHaveAttribute('aria-label', /à revoir|to review|para revisar/i);
  await lucas.eleve.getByTestId('frise-1').click();
  await expect(lucas.eleve.getByTestId('copy-prompt')).toHaveText('Capitale du Mexique ?');
  await expect(lucas.eleve.getByTestId('copy-option-1')).toBeChecked();

  // Rendre sa copie : le récapitulatif dit ce qui reste à revoir.
  await lucas.eleve.getByTestId('copy-hand-in-early').click();
  await expect(lucas.eleve.getByTestId('copy-hand-in-confirm')).toContainText(/1 question à revoir|1 question to review|1 pregunta para revisar/i);
  await lucas.eleve.getByTestId('copy-hand-in-confirm-yes').click();
  await expect(lucas.eleve.getByTestId('copy-closed')).toHaveText(RENDUE);
  await aucunResultat(lucas.eleve);

  // Léa, sans aménagement : dix minutes. Elle répond, puis recharge sa page.
  const lea = await entrerParSonNom(browser, adresse, 'Léa');
  await lea.eleve.getByTestId('copy-start').click();
  await expect(lea.eleve.getByTestId('copy-timer')).toHaveText(/^(10:00|9:[45]\d)$/);
  await lea.eleve.getByTestId('copy-option-2').check();
  await expect(lea.eleve.getByTestId('copy-status')).toHaveText(ENREGISTREE);

  // E9 : la clé gardée dans l'onglet lui rend son nom, sans le rechoisir, sur la même question.
  await lea.eleve.reload();
  await lea.eleve.getByRole('button', { name: REJOINDRE }).click();
  await expect(lea.eleve.getByTestId('copy-prompt')).toHaveText('Capitale du Mexique ?');
  await expect(lea.eleve.getByTestId('copy-option-2')).toBeChecked();
  await expect(lea.eleve.getByTestId('copy-timer')).toHaveText(/^9:[0-5]\d$/);
  await aucunResultat(lea.eleve);

  // Elda termine : la confirmation compte Léa, qui compose encore, et sa copie est ramassée.
  await page.getByTestId('finish').click();
  await expect(page.getByTestId('finish-composing')).toContainText('1');
  await page.getByTestId('finish-confirm-yes').click();
  await expect(lea.eleve.getByTestId('copy-closed')).toHaveText(TERMINEE);
  await aucunResultat(lea.eleve);

  await lucas.contexte.close();
  await lea.contexte.close();
});
