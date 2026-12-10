import { test, expect, type APIResponse, type Browser, type Page } from '@playwright/test';

/**
 * L'écran élève du quiz, de l'entrée par le QR à la fin de séance, dans les
 * deux modes (spec § 9).
 *
 * La banque et la séance sont créées par l'API : ce test prouve le parcours de
 * l'élève, pas les écrans de rédaction. Une banque PROPRE à chaque test, jamais
 * une banque partagée : une séance active verrouille sa banque, et un test qui
 * modifie une banque commune dépend de l'ordre des autres (#68).
 *
 * ⚠️ `/api/guest-token` est plafonné à cent jetons par heure. Ce fichier en
 * consomme deux par exécution : enchaîner les essais finira par rendre 429, et
 * un 429 n'est pas un échec du produit.
 */

const PSEUDO = /pseudo|nickname|apodo/i;
const REJOINDRE = /rejoindre|join|entrar/i;
// Ancrées : « Incorrecto » contient « correct ».
const JUSTE = /^(juste|correct)/i;
const FAUX = /^(faux|wrong|incorrecto)/i;

async function bearer(page: Page): Promise<Record<string, string>> {
  const res = await page.request.get('/api/auth/token');
  expect(res.ok(), 'le host doit rendre un JWT à une session connectée').toBeTruthy();
  const { token } = (await res.json()) as { token?: string };
  expect(token, 'le JWT doit être présent').toBeTruthy();
  return { Authorization: `Bearer ${token ?? ''}` };
}

async function json<T>(reponse: APIResponse, quoi: string): Promise<T> {
  expect(reponse.ok(), `${quoi} : HTTP ${String(reponse.status())} ${await reponse.text()}`).toBeTruthy();
  return (await reponse.json()) as T;
}

/** Deux questions : un choix (la bonne en position 1) puis une saisie. */
async function banqueDeDeuxQuestions(page: Page, auth: Record<string, string>): Promise<string> {
  const api = page.request;
  const banque = await json<{ id: string }>(
    await api.post('/api/modules/quiz/banks', { headers: auth, data: { name: `e2e eleve ${String(Date.now())}` } }),
    'créer la banque');

  const choix = await json<{ id: string }>(
    await api.post(`/api/modules/quiz/banks/${banque.id}/questions`, {
      headers: auth,
      data: { prompt: 'Capitale du Mexique ?', answerMode: 'choix' },
    }),
    'ajouter la question à choix');
  await json(
    await api.patch(`/api/modules/quiz/banks/${banque.id}/questions/${choix.id}`, {
      headers: auth,
      data: {
        options: [
          { rank: 1, label: 'Mexico', imageId: null, isCorrect: true },
          { rank: 2, label: 'Lima', imageId: null, isCorrect: false },
        ],
      },
    }),
    'poser les propositions');

  const saisie = await json<{ id: string }>(
    await api.post(`/api/modules/quiz/banks/${banque.id}/questions`, {
      headers: auth,
      data: { prompt: 'Couleur du ciel ?', answerMode: 'saisie' },
    }),
    'ajouter la question à saisie');
  await json(
    await api.patch(`/api/modules/quiz/banks/${banque.id}/questions/${saisie.id}`, {
      headers: auth,
      data: { acceptedAnswers: ['bleu'] },
    }),
    'poser la réponse acceptée');

  return banque.id;
}

/**
 * Ouvre la séance depuis l'écran animatrice et fait entrer un élève par
 * l'adresse que porte le QR, depuis un contexte neuf : aucun cookie, comme un
 * téléphone. Un `storageState` partagé ferait entrer l'animatrice comme invitée.
 */
async function ouvrirEtFaireEntrer(page: Page, browser: Browser, sessionId: string, pseudo: string) {
  await page.goto(`/modules/quiz/sessions/${sessionId}`);
  await page.getByTestId('open').click();
  await expect(page.getByTestId('join-code')).toBeVisible();
  await expect(page.getByTestId('join-qr')).toBeVisible();
  const adresse = await page.getByTestId('join-url').innerText();
  expect(adresse, 'sans tenantId, la page d entrée est une page morte').toContain('tenantId=');

  const contexte = await browser.newContext();
  const eleve = await contexte.newPage();
  // Le client socket.io est en `transports: ['websocket']` : toute réponse
  // part dans une trame, et la compter ne dépend d'aucun délai.
  const reponsesEnvoyees: string[] = [];
  eleve.on('websocket', (ws) => {
    ws.on('framesent', ({ payload }) => {
      if (typeof payload === 'string' && payload.includes('["answer"')) reponsesEnvoyees.push(payload);
    });
  });
  await eleve.goto(adresse);
  await eleve.getByLabel(PSEUDO).fill(pseudo);
  await eleve.getByRole('button', { name: REJOINDRE }).click();
  await expect(eleve.getByTestId('me')).toContainText(pseudo);
  await expect(page.getByTestId('participants')).toContainText(pseudo);
  return { contexte, eleve, reponsesEnvoyees };
}

test('défi : l élève entre par le QR, répond aux deux types de question, lit son podium', async ({ page, browser }) => {
  test.slow();
  const auth = await bearer(page);
  const deckId = await banqueDeDeuxQuestions(page, auth);
  const seance = await json<{ id: string }>(
    await page.request.post('/api/modules/quiz/sessions', {
      headers: auth,
      data: { deckId, mode: 'defi', maxParticipants: 4, defaultTimeLimit: 60 },
    }),
    'créer la séance');

  const { contexte, eleve, reponsesEnvoyees } = await ouvrirEtFaireEntrer(page, browser, seance.id, 'Ana');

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
  const seance = await json<{ id: string }>(
    await page.request.post('/api/modules/quiz/sessions', {
      headers: auth,
      data: { deckId, mode: 'controle', maxParticipants: 4, defaultTimeLimit: null },
    }),
    'créer la séance');

  const { contexte, eleve } = await ouvrirEtFaireEntrer(page, browser, seance.id, 'Bea');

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
  const seance = await json<{ id: string }>(
    await page.request.post('/api/modules/quiz/sessions', {
      headers: auth,
      data: { deckId, mode: 'controle', maxParticipants: 4, defaultTimeLimit: null },
    }),
    'créer la séance');

  await page.goto(`/modules/quiz/sessions/${seance.id}`);
  await page.getByTestId('open').click();
  const adresse = await page.getByTestId('join-url').innerText();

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
