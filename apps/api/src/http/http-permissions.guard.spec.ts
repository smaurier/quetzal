import { describe, it, expect } from 'vitest';
import { Controller, ForbiddenException, Get, Post, UnauthorizedException, type ExecutionContext } from '@nestjs/common';
import type { QuetzalModuleManifest } from '@quetzal/core';
import { HttpPermissionsGuard } from './http-permissions.guard';
import { buildHttpRegistry } from './http-policies';

@Controller('api/modules/quiz/sessions')
class SessionsDuModule {
  @Post(':id/open')
  open(): void {}

  @Get('secret')
  nonDeclaree(): void {}
}

@Controller('api/modules/quiz')
class ImagesDuModule {
  @Get('images/:hash')
  image(): void {}
}

@Controller('api/health')
class RouteDePlateforme {
  @Get()
  health(): void {}
}

class ModuleQuiz {}
Reflect.defineMetadata('controllers', [SessionsDuModule, ImagesDuModule], ModuleQuiz);

const manifest = {
  slug: 'quiz',
  apiModule: ModuleQuiz,
  permissions: {
    'http:POST /api/modules/quiz/sessions/:id/open': ['owner', 'creator'],
    'http:GET /api/modules/quiz/images/:hash': ['owner', 'creator', 'learner', 'guest'],
  },
} as unknown as QuetzalModuleManifest;

/** Le role tel que la base le donne : le JWT de Better-Auth n'en porte aucun. */
const rolesEnBase: Readonly<Record<string, string>> = {
  'u-owner': 'owner',
  'u-learner': 'learner',
  'u-inconnu': 'superadmin',
};

const guard = new HttpPermissionsGuard(buildHttpRegistry([manifest]), async (userId) => rolesEnBase[userId]);

function context(opts: {
  type?: string;
  controller: abstract new (...args: never[]) => unknown;
  handler: unknown;
  /** Absent : aucune requete authentifiee. */
  userId?: string;
  /** Ce que le jeton pretendrait, s'il portait un role. */
  roleDuJeton?: string;
}): ExecutionContext {
  const requete =
    opts.userId === undefined
      ? {}
      : { authContext: { userId: opts.userId, tenantId: 't', role: opts.roleDuJeton ?? null, locale: 'fr' } };
  return {
    getType: () => opts.type ?? 'http',
    getClass: () => opts.controller,
    getHandler: () => opts.handler,
    switchToHttp: () => ({ getRequest: () => requete }),
  } as unknown as ExecutionContext;
}

/**
 * Issue #113. Cote HTTP, les permissions du manifeste n'etaient lues par
 * personne : tout utilisateur authentifie du locataire pouvait appeler toute
 * route d'un module. Ce garde est le pendant de WsPermissionsGuard.
 */
describe('HttpPermissionsGuard', () => {
  it('laisse passer un contexte qui n est pas HTTP', async () => {
    await expect(
      guard.canActivate(context({ type: 'ws', controller: SessionsDuModule, handler: SessionsDuModule.prototype.open }))).resolves.toBe(true);
  });

  /**
   * ⛔ Mesure sur la recette locale : le JWT de Better-Auth ne porte AUCUN role
   * (claims : userId, tenantId, locale, name). La premiere version de ce garde
   * le lisait la, voyait tout le monde en invite, et refusait la proprietaire.
   */
  it('lit le role en base, et laisse passer un role declare pour la route', async () => {
    await expect(
      guard.canActivate(context({ controller: SessionsDuModule, handler: SessionsDuModule.prototype.open, userId: 'u-owner' }))).resolves.toBe(true);
  });

  /** La base fait foi : un role change prend effet sans attendre l'expiration du jeton. */
  it('ne croit jamais un role porte par le jeton', async () => {
    await expect(
      guard.canActivate(context({
        controller: SessionsDuModule,
        handler: SessionsDuModule.prototype.open,
        userId: 'u-learner',
        roleDuJeton: 'owner',
      }))).rejects.toThrow(ForbiddenException);
  });

  /** Le cas de l'issue : un eleve qui piloterait la seance projetee. */
  it('refuse, en 403, un role que la route ne declare pas', async () => {
    await expect(
      guard.canActivate(context({ controller: SessionsDuModule, handler: SessionsDuModule.prototype.open, userId: 'u-learner' }))).rejects.toThrow(
      ForbiddenException);
  });

  it('refuse, en 403, une route de module que le manifeste ne declare pas', async () => {
    await expect(
      guard.canActivate(context({ controller: SessionsDuModule, handler: SessionsDuModule.prototype.nonDeclaree, userId: 'u-owner' }))).rejects.toThrow(
      ForbiddenException);
  });

  /** Sans jeton, pas d'identite : 401, pour que le client sache qu'il doit se connecter. */
  it('refuse, en 401, une requete sans jeton sur une route reservee', async () => {
    await expect(
      guard.canActivate(context({ controller: SessionsDuModule, handler: SessionsDuModule.prototype.open }))).rejects.toThrow(
      UnauthorizedException);
  });

  /** Un `<img>` sur le telephone d'un eleve ne porte aucun jeton. */
  it('laisse passer une requete sans jeton sur une route ouverte aux invites', async () => {
    await expect(guard.canActivate(context({ controller: ImagesDuModule, handler: ImagesDuModule.prototype.image }))).resolves.toBe(true);
  });

  /**
   * Un role inconnu de la plateforme, ou un membre absent du locataire, ne vaut
   * rien de plus qu'un invite. Mais l'utilisateur est identifie : 403, se
   * reconnecter n'y changerait rien.
   */
  it('traite un role inconnu ou absent comme un invite, et refuse en 403', async () => {
    await expect(
      guard.canActivate(context({ controller: SessionsDuModule, handler: SessionsDuModule.prototype.open, userId: 'u-inconnu' }))).rejects.toThrow(
      ForbiddenException);
    await expect(
      guard.canActivate(context({ controller: SessionsDuModule, handler: SessionsDuModule.prototype.open, userId: 'u-sans-membre' }))).rejects.toThrow(
      ForbiddenException);
    await expect(
      guard.canActivate(context({ controller: ImagesDuModule, handler: ImagesDuModule.prototype.image, userId: 'u-inconnu' }))).resolves.toBe(true);
  });

  /** Sante, jeton invite : la plomberie de la plateforme n'a pas de matrice de module. */
  it('laisse passer une route qui n appartient a aucun module', async () => {
    await expect(
      guard.canActivate(context({ controller: RouteDePlateforme, handler: RouteDePlateforme.prototype.health }))).resolves.toBe(true);
  });
});
