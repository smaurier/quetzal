import { test, expect, type Page } from '@playwright/test';

/**
 * Issue #107 : masquer le nom des cartes, par partie (l'élève cherche l'image
 * du mot annoncé). Décisions de Sylvain du 10/12 :
 * - refusé, et dit, pour un jeu dont une carte n'a pas d'image ;
 * - nom accessible positionnel (« Card N »), jamais le mot, et Elda avertie
 *   que ce mode n'est pas jouable pour un élève qui ne voit pas les images.
 *
 * ⚠️ Libellés en anglais : c'est la langue du navigateur de test.
 */

const PNG_1PX = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';

interface Deck {
  id: string;
  isTemplate: boolean;
  cards: { id: string; rank: number; label: string }[];
}

async function bearer(page: Page): Promise<Record<string, string>> {
  const res = await page.request.get('/api/auth/token');
  expect(res.ok()).toBeTruthy();
  const { token } = (await res.json()) as { token?: string };
  return { Authorization: `Bearer ${token ?? ''}` };
}

test('masquer les noms est refusé, et dit, pour un jeu dont une carte n a pas d image', async ({ page }) => {
  const auth = await bearer(page);
  const { decks } = (await (await page.request.get('/api/modules/loto/decks', { headers: auth })).json()) as {
    decks: Deck[];
  };
  const gabarit = decks.find((d) => d.isTemplate);
  expect(gabarit, 'la lotería traditionnelle du seed n a aucune image').toBeDefined();

  await page.goto('/modules/loto');
  await page.locator('select').selectOption(gabarit?.id ?? '');
  await page.getByTestId('show-card-names').uncheck();
  await expect(page.getByTestId('hidden-names-warning')).toBeVisible();
  await page.getByTestId('create-game').click();

  await expect(page.getByTestId('decks-error')).toContainText(/has no image/);
  await expect(page).toHaveURL(/\/modules\/loto$/);
});

test('noms masqués : la tabla de l élève ne montre ni ne dit le mot', async ({ page, browser }) => {
  test.slow();
  const auth = await bearer(page);
  const { decks } = (await (await page.request.get('/api/modules/loto/decks', { headers: auth })).json()) as {
    decks: Deck[];
  };
  const gabarit = decks.find((d) => d.isTemplate);
  // Une copie de travail, jamais le gabarit partagé (#68), illustrée carte par carte.
  const copie = (await (
    await page.request.post('/api/modules/loto/decks', {
      headers: auth,
      data: { name: `e2e noms masques ${String(Date.now())}`, duplicateOf: gabarit?.id },
    })
  ).json()) as Deck;
  for (const carte of copie.cards) {
    const res = await page.request.post(`/api/modules/loto/decks/${copie.id}/cards/${String(carte.rank)}/image`, {
      headers: auth,
      data: { mimeType: 'image/png', data: PNG_1PX },
    });
    expect(res.ok(), `image de la carte ${String(carte.rank)}`).toBeTruthy();
  }

  const partie = (await (
    await page.request.post('/api/modules/loto/games', {
      headers: auth,
      data: { deckId: copie.id, patterns: ['linea'], maxTeams: 6, falseClaimPenaltyDraws: 0, showCardNames: false },
    })
  ).json()) as { id: string };
  expect((await page.request.post(`/api/modules/loto/games/${partie.id}/open`, { headers: auth })).ok()).toBeTruthy();

  await page.goto(`/modules/loto/games/${partie.id}`);
  const adresse = await page.getByTestId('join-url').innerText();

  const contexte = await browser.newContext();
  const eleve = await contexte.newPage();
  await eleve.goto(adresse);
  await eleve.getByLabel(/nickname|pseudo|apodo/i).fill('Ana');
  await eleve.getByRole('button', { name: /join|rejoindre|entrar/i }).click();

  const tabla = eleve.getByTestId('tabla');
  await expect(tabla.locator('button')).toHaveCount(16);
  // Le nom accessible est la position, jamais le mot.
  await expect(tabla.locator('button').first()).toHaveAccessibleName('Card 1');
  await expect(tabla.locator('button').nth(15)).toHaveAccessibleName('Card 16');
  const nomsDuJeu = copie.cards.map((c) => c.label);
  const visible = await tabla.innerText();
  for (const nom of nomsDuJeu) expect(visible, `le mot « ${nom} » ne s affiche pas`).not.toContain(nom);
  // Et l'image, elle, est CHARGÉE : c'est elle que l'élève cherche.
  await expect
    .poll(() =>
      tabla.locator('img').first().evaluate((el) => el instanceof HTMLImageElement && el.complete && el.naturalWidth > 0))
    .toBe(true);

  await contexte.close();
});
