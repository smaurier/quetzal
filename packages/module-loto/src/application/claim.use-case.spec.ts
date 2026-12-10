import { describe, it, expect } from 'vitest';
import type { EventBus } from '@quetzal/core';
import {
  GameNotFoundError,
  GameNotRunningError,
  TeamBlockedError,
  TeamNotFoundError,
} from '../domain/errors.js';
import { ClaimUseCase } from './claim.use-case.js';
import { FakeGameRepository, RecordingEventBus } from './testing/fake-repositories.js';
import type { GameSettings } from '../domain/ports/game.repository.js';

const SETTINGS: GameSettings = { patterns: ['linea'], falseClaimPenaltyDraws: 3, maxTeams: 6, guestLocale: null, showCardNames: true };
const TABLA = ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h', 'i', 'j', 'k', 'l', 'm', 'n', 'o', 'p'];

async function build(penalty = 3) {
  const games = new FakeGameRepository();
  const bus = new RecordingEventBus();
  const game = await games.create({
    deckId: 'deck-1',
    createdBy: 'u-1',
    joinCode: 'AAA222',
    settings: { ...SETTINGS, falseClaimPenaltyDraws: penalty },
  });
  await games.freezeCards(
    game.id,
    TABLA.map((label, i) => ({ rank: i + 1, label, imageId: null })),
  );
  await games.setStatus(game.id, 'running');
  const team = await games.createTeam(game.id, { teamIndex: 0, cardIds: [...TABLA] });
  const useCase = new ClaimUseCase(games, bus as unknown as EventBus);
  return { games, bus, game, team, useCase };
}

/** Enregistre des tirages réels, comme le ferait le cas d usage de tirage. */
async function draw(games: FakeGameRepository, gameId: string, cardIds: string[]): Promise<void> {
  // Reprend après les tirages déjà enregistrés : appendDraw refuse un rang
  // déjà pris (course entre deux appuis), et repartir de zéro à chaque appel
  // percuterait les tirages d un appel précédent dans le même test.
  let order = games.draws.get(gameId)?.length ?? 0;
  for (const cardId of cardIds) await games.appendDraw(gameId, ++order, cardId);
}

const DEUX: GameSettings = { patterns: ['linea', 'llena'], falseClaimPenaltyDraws: 3, maxTeams: 6, guestLocale: null, showCardNames: true };

/**
 * Permutation de TABLA où aucune ligne, colonne ni diagonale ne contient les
 * quatre cartes 'a', 'b', 'c', 'd' ensemble. Nécessaire à buildDeuxEquipes :
 * le jeu n a que seize cartes, donc les deux équipes ont forcément les mêmes,
 * et seul l ordre les distingue.
 */
const AUTRE_TABLA = ['e', 'a', 'f', 'g', 'b', 'h', 'i', 'j', 'k', 'l', 'm', 'c', 'n', 'o', 'd', 'p'];

async function createRunningGame(settings: GameSettings) {
  const games = new FakeGameRepository();
  const bus = new RecordingEventBus();
  const game = await games.create({
    deckId: 'deck-1',
    createdBy: 'u-1',
    joinCode: 'AAA222',
    settings,
  });
  await games.freezeCards(
    game.id,
    TABLA.map((label, i) => ({ rank: i + 1, label, imageId: null })),
  );
  await games.setStatus(game.id, 'running');
  const useCase = new ClaimUseCase(games, bus as unknown as EventBus);
  return { games, bus, game, useCase };
}

/**
 * Monte une partie où la première figure de la liste est déjà gagnable : la
 * ligne 0 de la tabla ('a', 'b', 'c', 'd') vient d être tirée.
 */
async function buildGagnant(settings: GameSettings) {
  const { games, bus, game, useCase } = await createRunningGame(settings);
  const team = await games.createTeam(game.id, { teamIndex: 0, cardIds: [...TABLA] });
  await draw(games, game.id, ['a', 'b', 'c', 'd']);
  return { games, bus, game, team, useCase };
}

/**
 * Deux équipes sur les mêmes seize cartes : team gagne la ligne 0, autre ne
 * gagne rien avec le même tirage.
 */
async function buildDeuxEquipes(settings: GameSettings) {
  const { games, bus, game, useCase } = await createRunningGame(settings);
  const team = await games.createTeam(game.id, { teamIndex: 0, cardIds: [...TABLA] });
  const autre = await games.createTeam(game.id, { teamIndex: 1, cardIds: [...AUTRE_TABLA] });
  await draw(games, game.id, ['a', 'b', 'c', 'd']);
  return { games, bus, game, team, autre, useCase };
}

describe('ClaimUseCase', () => {
  it('valide une réclamation appuyée sur une ligne réellement tirée', async () => {
    const { games, bus, game, team, useCase } = await build();
    await draw(games, game.id, ['a', 'b', 'c', 'd']);

    const result = await useCase.execute({ gameId: game.id, teamId: team.id });

    expect(result.valid).toBe(true);
    const reloaded = await games.findById(game.id);
    expect(reloaded?.status).toBe('finished');
    expect(reloaded?.wonByTeamId).toBe(team.id);
    expect(bus.names()).toContain('loto.game.finished');
  });

  it('LE TEST QUI COMPTE : un marquage parfait sans aucun tirage ne gagne rien', async () => {
    const { games, game, team, useCase } = await build();
    // L équipe prétend avoir marqué une línea entière. Le serveur n a rien tiré.
    await games.setMarks(team.id, ['a', 'b', 'c', 'd']);

    const result = await useCase.execute({ gameId: game.id, teamId: team.id });

    expect(result.valid).toBe(false);
    const reloaded = await games.findById(game.id);
    expect(reloaded?.status).toBe('running');
    expect(reloaded?.wonByTeamId).toBeNull();
  });

  it('un marquage falsifié coûte la pénalité, comme n importe quelle fausse réclamation', async () => {
    const { games, game, team, useCase } = await build(3);
    await draw(games, game.id, ['a', 'b']);
    await games.setMarks(team.id, ['a', 'b', 'c', 'd']);

    const result = await useCase.execute({ gameId: game.id, teamId: team.id });

    expect(result.valid).toBe(false);
    expect(result.blockedUntilDraw).toBe(5);
    const teams = await games.teams(game.id);
    expect(teams[0]?.blockedUntilDraw).toBe(5);
  });

  it('publie claim.rejected sur une fausse réclamation', async () => {
    const { games, bus, game, team, useCase } = await build();
    await draw(games, game.id, ['a']);

    await useCase.execute({ gameId: game.id, teamId: team.id });

    expect(bus.names()).toEqual(['loto.claim.rejected']);
    expect(bus.names()).not.toContain('loto.game.finished');
  });

  it('enregistre chaque réclamation, valide ou non', async () => {
    const { games, game, team, useCase } = await build();
    await draw(games, game.id, ['a']);
    await useCase.execute({ gameId: game.id, teamId: team.id });

    expect(games.claims).toHaveLength(1);
    expect(games.claims[0]).toMatchObject({ teamId: team.id, atDraw: 1, valid: false });
  });

  it('refuse une réclamation tant que la pénalité court', async () => {
    const { games, game, team, useCase } = await build(3);
    await draw(games, game.id, ['a', 'b']);
    await useCase.execute({ gameId: game.id, teamId: team.id });

    await draw(games, game.id, ['c']);
    await expect(useCase.execute({ gameId: game.id, teamId: team.id })).rejects.toBeInstanceOf(TeamBlockedError);
  });

  it('libère l équipe au tirage de la borne', async () => {
    const { games, game, team, useCase } = await build(3);
    await draw(games, game.id, ['a', 'b']);
    await useCase.execute({ gameId: game.id, teamId: team.id });

    await draw(games, game.id, ['c', 'd', 'e']);
    const result = await useCase.execute({ gameId: game.id, teamId: team.id });
    expect(result.valid).toBe(true);
  });

  it('sans pénalité configurée, une fausse réclamation ne bloque rien', async () => {
    const { games, game, team, useCase } = await build(0);
    await draw(games, game.id, ['a']);

    const result = await useCase.execute({ gameId: game.id, teamId: team.id });
    expect(result.blockedUntilDraw).toBe(0);

    const again = await useCase.execute({ gameId: game.id, teamId: team.id });
    expect(again.valid).toBe(false);
  });

  it('refuse de réclamer dans une partie qui n est pas en cours', async () => {
    const { games, game, team, useCase } = await build();
    await games.setStatus(game.id, 'open');
    await expect(useCase.execute({ gameId: game.id, teamId: team.id })).rejects.toBeInstanceOf(GameNotRunningError);
  });

  it('refuse une équipe inconnue', async () => {
    const { game, useCase } = await build();
    await expect(useCase.execute({ gameId: game.id, teamId: 'absent' })).rejects.toBeInstanceOf(TeamNotFoundError);
  });

  it('refuse une partie inconnue', async () => {
    const { team, useCase } = await build();
    await expect(useCase.execute({ gameId: 'absent', teamId: team.id })).rejects.toBeInstanceOf(GameNotFoundError);
  });

  it('une figure intermediaire gagnee avance l index et laisse la partie courir', async () => {
    const { games, useCase, game, team } = await buildGagnant({ ...DEUX });

    const result = await useCase.execute({ gameId: game.id, teamId: team.id });

    expect(result.valid).toBe(true);
    const apres = await games.findById(game.id);
    expect(apres?.patternIndex).toBe(1);
    expect(apres?.status).toBe('running');
    expect(apres?.wonByTeamId).toBe(team.id);
  });

  it('la derniere figure gagnee termine la partie', async () => {
    const { games, useCase, game, team } = await buildGagnant({
      patterns: ['linea'], falseClaimPenaltyDraws: 3, maxTeams: 6, guestLocale: null, showCardNames: true,
    });

    await useCase.execute({ gameId: game.id, teamId: team.id });

    const apres = await games.findById(game.id);
    expect(apres?.status).toBe('finished');
    expect(apres?.patternIndex).toBe(0);
  });

  // Decision D5. Deux equipes qui crient ensemble est la situation normale en
  // classe : la seconde ne gagne pas, mais la punir serait injuste.
  it('au tirage d une victoire, une reclamation ratee ne bloque personne', async () => {
    const { games, useCase, game, team, autre } = await buildDeuxEquipes({ ...DEUX });
    await useCase.execute({ gameId: game.id, teamId: team.id });

    const result = await useCase.execute({ gameId: game.id, teamId: autre.id });

    expect(result.valid).toBe(false);
    expect(result.blockedUntilDraw).toBe(0);
    const equipes = await games.teams(game.id);
    expect(equipes.find((e) => e.id === autre.id)?.blockedUntilDraw).toBe(0);
  });

  it('hors tirage de victoire, une reclamation ratee bloque toujours', async () => {
    const { useCase, game, autre } = await buildDeuxEquipes({ ...DEUX });

    const result = await useCase.execute({ gameId: game.id, teamId: autre.id });

    expect(result.valid).toBe(false);
    expect(result.blockedUntilDraw).toBeGreaterThan(0);
  });

  it('juge la reclamation contre la figure EN COURS, pas la premiere', async () => {
    const { games, useCase, game, team } = await buildGagnant({ ...DEUX });
    await games.advancePattern(game.id, 0);

    const result = await useCase.execute({ gameId: game.id, teamId: team.id });

    // La tabla gagne la linea, pas la llena : apres avance, la meme
    // reclamation doit echouer.
    expect(result.valid).toBe(false);
  });

  // ⭐ Le cas qui manquait : la course du compare-and-set est perdue, mais la
  // reclamation etait authentiquement gagnante. L equipe n est pas punie, et
  // elle n est pas non plus la gagnante de cette figure.
  it('une figure gagnee perdue dans la course n ecrit rien et n emet rien', async () => {
    const { games, bus, useCase, game, team } = await buildGagnant({ ...DEUX });
    games.failNextAdvancePattern = true;

    const result = await useCase.execute({ gameId: game.id, teamId: team.id });

    expect(result.valid).toBe(true);
    expect(result.outcome).toBe('pattern-won-by-other');
    const apres = await games.findById(game.id);
    expect(apres?.wonByTeamId).toBeNull();
    expect(apres?.patternIndex).toBe(0);
    expect(bus.names()).not.toContain('loto.pattern.won');
  });

  it('outcome pattern-won sur une figure intermediaire gagnee normalement', async () => {
    const { useCase, game, team } = await buildGagnant({ ...DEUX });

    const result = await useCase.execute({ gameId: game.id, teamId: team.id });

    expect(result.outcome).toBe('pattern-won');
  });

  it('outcome game-finished sur la derniere figure gagnee', async () => {
    const { useCase, game, team } = await buildGagnant({
      patterns: ['linea'], falseClaimPenaltyDraws: 3, maxTeams: 6, guestLocale: null, showCardNames: true,
    });

    const result = await useCase.execute({ gameId: game.id, teamId: team.id });

    expect(result.outcome).toBe('game-finished');
  });

  it('outcome rejected sur une reclamation invalide', async () => {
    const { games, game, team, useCase } = await build();
    await draw(games, game.id, ['a']);

    const result = await useCase.execute({ gameId: game.id, teamId: team.id });

    expect(result.outcome).toBe('rejected');
  });
});
