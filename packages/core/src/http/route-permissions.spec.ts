import { describe, expect, it } from 'vitest';
import { Controller, Delete, Get, Post } from '@nestjs/common';
import type { PermissionMatrix } from '../module-contract.js';
import { canCallHttpRoute, routeKeysOf } from './route-permissions.js';

/**
 * Issue #113 : les permissions HTTP du manifeste n'etaient lues par aucun
 * garde. Cote WebSocket, le « fail closed » etait reel ; cote HTTP, il n'etait
 * que declaratif. Cette regle est celle que le garde de la plateforme applique.
 */

const matrice: PermissionMatrix = {
  'http:POST /api/modules/quiz/sessions/:id/open': ['owner', 'creator'],
  'http:GET /api/modules/quiz/images/:hash': ['owner', 'creator', 'learner', 'guest'],
  'http:GET /api/modules/quiz/banks/:id': ['owner', 'creator'],
};

describe('canCallHttpRoute', () => {
  it('laisse passer un role declare pour la route', () => {
    expect(canCallHttpRoute(matrice, ['http:POST /api/modules/quiz/sessions/:id/open'], 'creator')).toBe(true);
  });

  /** Le cas que l'issue nomme : un eleve qui piloterait la seance projetee. */
  it('refuse un role que la route ne declare pas', () => {
    expect(canCallHttpRoute(matrice, ['http:POST /api/modules/quiz/sessions/:id/open'], 'learner')).toBe(false);
  });

  /** Fail closed : ce que le manifeste ne declare pas n'est ouvert a personne. */
  it('refuse une route que le manifeste ne declare pas, meme a la proprietaire', () => {
    expect(canCallHttpRoute(matrice, ['http:POST /api/modules/quiz/sessions/:id/finish'], 'owner')).toBe(false);
  });

  /** Fail closed jusqu'au bout : un gestionnaire dont on ne lit aucune cle n'ouvre rien. */
  it('refuse quand aucune cle de route n est connue', () => {
    expect(canCallHttpRoute(matrice, [], 'owner')).toBe(false);
  });

  /**
   * Un `<img src>` sur le telephone d'un eleve ne porte aucun jeton. Une
   * requete anonyme vaut donc un invite : elle passe la ou `guest` est declare,
   * et nulle part ailleurs.
   */
  it('traite une requete sans role comme un invite', () => {
    expect(canCallHttpRoute(matrice, ['http:GET /api/modules/quiz/images/:hash'], undefined)).toBe(true);
    expect(canCallHttpRoute(matrice, ['http:GET /api/modules/quiz/banks/:id'], undefined)).toBe(false);
  });

  /** Le manifeste nomme ses parametres comme il veut : `:id` y vaut `:bankId` du controleur. */
  it('compare les routes sans tenir compte du nom des parametres', () => {
    expect(canCallHttpRoute(matrice, ['http:GET /api/modules/quiz/banks/:bankId'], 'owner')).toBe(true);
  });

  /**
   * ⛔ Issue #87 : normaliser la cle entiere confondait les verbes d'un meme
   * chemin. Un DELETE ne doit pas heriter des droits du GET.
   */
  it('ne confond pas deux verbes sur le meme chemin', () => {
    expect(canCallHttpRoute(matrice, ['http:DELETE /api/modules/quiz/banks/:id'], 'owner')).toBe(false);
  });
});

@Controller('api/modules/quiz/sessions')
class SessionsDeTest {
  @Post(':id/open')
  open(): void {}

  @Get()
  list(): void {}

  @Delete(':id')
  remove(): void {}
}

describe('routeKeysOf', () => {
  it('lit la cle de route d un gestionnaire, prefixe du controleur compris', () => {
    expect(routeKeysOf(SessionsDeTest, SessionsDeTest.prototype.open)).toEqual([
      'http:POST /api/modules/quiz/sessions/:id/open',
    ]);
  });

  it('lit la racine du controleur pour un gestionnaire sans chemin', () => {
    expect(routeKeysOf(SessionsDeTest, SessionsDeTest.prototype.list)).toEqual(['http:GET /api/modules/quiz/sessions']);
  });

  it('lit le verbe de chaque gestionnaire', () => {
    expect(routeKeysOf(SessionsDeTest, SessionsDeTest.prototype.remove)).toEqual([
      'http:DELETE /api/modules/quiz/sessions/:id',
    ]);
  });

  /** Une methode sans decorateur de route n'est pas une route : aucune cle, donc refusee. */
  it('ne rend aucune cle pour une methode qui n est pas une route', () => {
    function pasUneRoute(): void {}
    expect(routeKeysOf(SessionsDeTest, pasUneRoute)).toEqual([]);
  });
});
