import { test, expect } from '@playwright/test';
import {
  PSEUDO,
  REJOINDRE,
  banqueDeDeuxQuestions,
  bearer,
  creerSeance,
  faireEntrer,
  json,
  ouvrir,
} from './quiz-outils.js';

/**
 * L'écran élève du quiz, de l'entrée par le QR à la fin de séance, dans les
 * deux modes (spec § 9).
 *
 * La banque et la séance sont créées par l'API (`quiz-outils.ts`) : ce test
 * prouve le parcours de l'élève, pas les écrans de rédaction.
 *
 * ⚠️ `/api/guest-token` est plafonné à cent jetons par heure. Ce fichier en
 * consomme deux par exécution : enchaîner les essais finira par rendre 429, et
 * un 429 n'est pas un échec du produit.
 */

// Ancrées : « Incorrecto » contient « correct ».
const JUSTE = /^(juste|correct)/i;
const FAUX = /^(faux|wrong|incorrecto)/i;

test('défi : l élève entre par le QR, répond aux deux types de question, lit son podium', async ({ page, browser }) => {
  test.slow();
  const auth = await bearer(page);
  const deckId = await banqueDeDeuxQuestions(page, auth);
  const sessionId = await creerSeance(page, auth, { deckId, mode: 'defi', defaultTimeLimit: 60 });

  const { contexte, eleve, reponsesEnvoyees } = await faireEntrer(page, browser, await ouvrir(page, sessionId), 'Ana');

  await page.getByTestId('start').click();
  await page.getByTestId('next').click();

  // Le décompte visible, et sa zone d'annonce présente. Les jalons eux-mêmes
  // (30 s, 20 s, …) sont prouvés par `countdown.spec.ts` : les attendre ici
  // coûterait trente secondes par exécution.
  await expect(eleve.getByTestId('countdown')).toBeVisible();
  await expect(eleve.getByTestId('countdown-announce')).toBeAttached();

  await eleve.getByTestId('option-1').click();
  await expect(eleve.getByTestId('answer-result')).toHaveText(JUSTE);

  // Un second appui ne part pas. `force` : Playwright refuse de cliquer un
  // élément `aria-disabled`, or c'est la garde du gestionnaire qu'on éprouve
  // (un doigt ne lit pas `aria-disabled`).
  // ⛔ Compter les trames, et non attendre l'absence d'un refus : une absence
  // est vraie tout de suite, avant que le refus ait eu le temps d'arriver. La
  // première version de ce test passait garde retirée.
  await expect(eleve.getByTestId('option-2')).toHaveAttribute('aria-disabled', 'true');
  await eleve.getByTestId('option-2').click({ force: true });
  await eleve.getByTestId('option-1').click({ force: true });

  await page.getByTestId('close').click();
  await expect(page.getByTestId('question-result')).toBeVisible();
  await expect(eleve.getByTestId('my-score')).toBeVisible();
  // Compté APRÈS la fermeture, reçue par la même socket : toute trame partie
  // aux clics précédents a forcément déjà été vue.
  expect(reponsesEnvoyees, 'une seule réponse par question').toHaveLength(1);
  await expect(eleve.getByTestId('answer-result')).toHaveText(JUSTE);

  await page.getByTestId('next').click();
  // La casse ne compte pas par défaut : « Bleu » vaut « bleu ».
  await eleve.getByLabel(/ta réponse|your answer|tu respuesta/i).fill('Bleu');
  await eleve.getByTestId('send-answer').click();
  await expect(eleve.getByTestId('answer-result')).toHaveText(JUSTE);

  await page.getByTestId('finish').click();
  await expect(eleve.getByTestId('podium')).toContainText('Ana');

  await contexte.close();
});

test('contrôle : aucun minuteur, et une mauvaise réponse se lit comme telle', async ({ page, browser }) => {
  test.slow();
  const auth = await bearer(page);
  const deckId = await banqueDeDeuxQuestions(page, auth);
  const sessionId = await creerSeance(page, auth, { deckId, mode: 'controle', defaultTimeLimit: null });

  const { contexte, eleve } = await faireEntrer(page, browser, await ouvrir(page, sessionId), 'Bea');

  await page.getByTestId('start').click();
  await page.getByTestId('next').click();

  // ⛔ D6 et spec § 8 : aucun minuteur en mode contrôle, donc aucun décompte.
  // C'est ce qui sort ce mode de WCAG 2.2.1, et ce qui fait que le défi n'est
  // jamais le seul canal vers un contenu.
  await expect(eleve.getByTestId('option-1')).toBeVisible();
  await expect(eleve.getByTestId('countdown')).toHaveCount(0);

  await eleve.getByTestId('option-2').click();
  await expect(eleve.getByTestId('answer-result')).toHaveText(FAUX);

  await page.getByTestId('close').click();
  await page.getByTestId('finish').click();
  await expect(eleve.getByTestId('podium')).toContainText('Bea');

  await contexte.close();
});

/**
 * Relecture du 10/12 : un refus d'entrée remplaçait tout l'écran par une
 * phrase, sans formulaire ni bouton. Un pseudo fait d'espaces passe le jeton
 * (borné sans être nettoyé) puis est refusé par la passerelle : l'élève lisait
 * « choisis-en un autre » sans aucun moyen de le faire.
 */
test('un pseudo refusé ramène au formulaire, et l élève entre ensuite', async ({ page, browser }) => {
  const auth = await bearer(page);
  const deckId = await banqueDeDeuxQuestions(page, auth);
  const sessionId = await creerSeance(page, auth, { deckId, mode: 'controle', defaultTimeLimit: null });
  const adresse = await ouvrir(page, sessionId);

  const contexte = await browser.newContext();
  const eleve = await contexte.newPage();
  await eleve.goto(adresse);
  await eleve.getByLabel(PSEUDO).fill('   ');
  await eleve.getByRole('button', { name: REJOINDRE }).click();
  await expect(eleve.getByTestId('join-error')).toBeVisible();

  await eleve.getByTestId('join-retry').click();
  await eleve.getByLabel(PSEUDO).fill('Cleo');
  await eleve.getByRole('button', { name: REJOINDRE }).click();
  await expect(eleve.getByTestId('me')).toContainText('Cleo');
  await expect(page.getByTestId('participants')).toContainText('Cleo');

  await contexte.close();
});

/**
 * Issue #83, spec D4 : au-delà du plafond, l'arrivant rejoint une équipe au
 * lieu d'être refusé. Décision du 10/12 : la première réponse de l'équipe
 * compte, et le coéquipier ne peut plus répondre une fois l'équipe jugée.
 */
test('équipes : au-delà du plafond, deux élèves partagent une place et une réponse', async ({ page, browser }) => {
  test.slow();
  const auth = await bearer(page);
  const deckId = await banqueDeDeuxQuestions(page, auth);
  const seance = await json<{ id: string }>(
    await page.request.post('/api/modules/quiz/sessions', {
      headers: auth,
      data: { deckId, mode: 'controle', maxParticipants: 1, defaultTimeLimit: null },
    }),
    'créer la séance');

  const adresse = await ouvrir(page, seance.id);
  const ana = await faireEntrer(page, browser, adresse, 'Ana');
  const bea = await faireEntrer(page, browser, adresse, 'Bea');

  // Une seule place, deux élèves : une équipe, pas un refus.
  await expect(page.getByTestId('participant-count')).toContainText('1');
  await expect(bea.eleve.getByTestId('me')).toContainText('Ana');
  await expect(bea.eleve.getByTestId('me')).toContainText('Bea');

  await page.getByTestId('start').click();
  await page.getByTestId('next').click();
  await ana.eleve.getByTestId('option-1').click();

  // Le résultat arrive aux DEUX membres, et le coéquipier ne peut plus répondre.
  await expect(ana.eleve.getByTestId('answer-result')).toHaveText(JUSTE);
  await expect(bea.eleve.getByTestId('answer-result')).toHaveText(JUSTE);
  await expect(bea.eleve.getByTestId('option-2')).toHaveAttribute('aria-disabled', 'true');
  await bea.eleve.getByTestId('option-2').click({ force: true });

  await page.getByTestId('close').click();
  await expect(bea.eleve.getByTestId('my-score')).toBeVisible();
  expect(bea.reponsesEnvoyees, 'le coéquipier n a rien envoyé').toHaveLength(0);

  await page.getByTestId('finish').click();
  await expect(ana.eleve.getByTestId('podium').locator('li')).toHaveCount(1);

  await ana.contexte.close();
  await bea.contexte.close();
});
