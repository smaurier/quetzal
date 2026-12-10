import { expect, type APIResponse, type Browser, type BrowserContext, type Page } from '@playwright/test';

/**
 * Les gestes communs aux e2e du quiz. Pas un `*.spec.ts` : Playwright ne le
 * prend pas pour un test.
 */

export const PSEUDO = /pseudo|nickname|apodo/i;
export const REJOINDRE = /rejoindre|join|entrar/i;

export async function bearer(page: Page): Promise<Record<string, string>> {
  const res = await page.request.get('/api/auth/token');
  expect(res.ok(), 'le host doit rendre un JWT à une session connectée').toBeTruthy();
  const { token } = (await res.json()) as { token?: string };
  expect(token, 'le JWT doit être présent').toBeTruthy();
  return { Authorization: `Bearer ${token ?? ''}` };
}

export async function json<T>(reponse: APIResponse, quoi: string): Promise<T> {
  expect(reponse.ok(), `${quoi} : HTTP ${String(reponse.status())} ${await reponse.text()}`).toBeTruthy();
  return (await reponse.json()) as T;
}

/**
 * Deux questions : un choix (la bonne en position 1) puis une saisie. Une
 * banque PROPRE à chaque test : une séance active verrouille sa banque, et un
 * test qui modifie une banque commune dépend de l'ordre des autres (#68).
 */
export async function banqueDeDeuxQuestions(page: Page, auth: Record<string, string>): Promise<string> {
  const api = page.request;
  const banque = await json<{ id: string }>(
    await api.post('/api/modules/quiz/banks', { headers: auth, data: { name: `e2e quiz ${String(Date.now())}` } }),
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

export async function creerSeance(
  page: Page,
  auth: Record<string, string>,
  data: { deckId: string; mode: 'defi' | 'controle'; defaultTimeLimit: number | null }): Promise<string> {
  const seance = await json<{ id: string }>(
    await page.request.post('/api/modules/quiz/sessions', { headers: auth, data: { ...data, maxParticipants: 4 } }),
    'créer la séance');
  return seance.id;
}

/** Ouvre la séance depuis l'écran animatrice et rend l'adresse que porte le QR. */
export async function ouvrir(page: Page, sessionId: string): Promise<string> {
  await page.goto(`/modules/quiz/sessions/${sessionId}`);
  await page.getByTestId('open').click();
  await expect(page.getByTestId('join-code')).toBeVisible();
  await expect(page.getByTestId('join-qr')).toBeVisible();
  const adresse = await page.getByTestId('join-url').innerText();
  expect(adresse, 'sans tenantId, la page d entrée est une page morte').toContain('tenantId=');
  return adresse;
}

export interface Eleve {
  contexte: BrowserContext;
  eleve: Page;
  /** Chaque trame `answer` partie sur la socket, dans l'ordre. */
  reponsesEnvoyees: string[];
}

/**
 * Un élève entre par l'adresse du QR, depuis un contexte neuf : aucun cookie,
 * comme un téléphone. Un `storageState` partagé ferait entrer l'animatrice
 * comme invitée.
 */
export async function faireEntrer(page: Page, browser: Browser, adresse: string, pseudo: string): Promise<Eleve> {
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
