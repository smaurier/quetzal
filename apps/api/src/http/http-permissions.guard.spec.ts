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

const guard = new HttpPermissionsGuard(buildHttpRegistry([manifest]));

function context(opts: {
  type?: string;
  controller: abstract new (...args: never[]) => unknown;
  handler: unknown;
  role?: string | null;
}): ExecutionContext {
  const requete = opts.role === undefined ? {} : { authContext: { userId: 'u', tenantId: 't', role: opts.role } };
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
  it('laisse passer un contexte qui n est pas HTTP', () => {
    expect(guard.canActivate(context({ type: 'ws', controller: SessionsDuModule, handler: SessionsDuModule.prototype.open }))).toBe(true);
  });

  it('laisse passer un role declare pour la route', () => {
    expect(guard.canActivate(context({ controller: SessionsDuModule, handler: SessionsDuModule.prototype.open, role: 'owner' }))).toBe(true);
  });

  /** Le cas de l'issue : un eleve qui piloterait la seance projetee. */
  it('refuse, en 403, un role que la route ne declare pas', () => {
    expect(() =>
      guard.canActivate(context({ controller: SessionsDuModule, handler: SessionsDuModule.prototype.open, role: 'learner' }))).toThrow(
      ForbiddenException);
  });

  it('refuse, en 403, une route de module que le manifeste ne declare pas', () => {
    expect(() =>
      guard.canActivate(context({ controller: SessionsDuModule, handler: SessionsDuModule.prototype.nonDeclaree, role: 'owner' }))).toThrow(
      ForbiddenException);
  });

  /** Sans jeton, pas d'identite : 401, pour que le client sache qu'il doit se connecter. */
  it('refuse, en 401, une requete sans jeton sur une route reservee', () => {
    expect(() => guard.canActivate(context({ controller: SessionsDuModule, handler: SessionsDuModule.prototype.open }))).toThrow(
      UnauthorizedException);
  });

  /** Un `<img>` sur le telephone d'un eleve ne porte aucun jeton. */
  it('laisse passer une requete sans jeton sur une route ouverte aux invites', () => {
    expect(guard.canActivate(context({ controller: ImagesDuModule, handler: ImagesDuModule.prototype.image }))).toBe(true);
  });

  /**
   * Un role inconnu de la plateforme ne vaut rien de plus qu'un invite. Mais
   * l'utilisateur est identifie : 403, se reconnecter n'y changerait rien.
   */
  it('traite un role inconnu comme un invite, et refuse en 403', () => {
    expect(() =>
      guard.canActivate(context({ controller: SessionsDuModule, handler: SessionsDuModule.prototype.open, role: 'superadmin' }))).toThrow(
      ForbiddenException);
    expect(guard.canActivate(context({ controller: ImagesDuModule, handler: ImagesDuModule.prototype.image, role: 'superadmin' }))).toBe(true);
  });

  /** Sante, jeton invite : la plomberie de la plateforme n'a pas de matrice de module. */
  it('laisse passer une route qui n appartient a aucun module', () => {
    expect(guard.canActivate(context({ controller: RouteDePlateforme, handler: RouteDePlateforme.prototype.health }))).toBe(true);
  });
});
