import {
  ForbiddenException,
  Injectable,
  UnauthorizedException,
  type CanActivate,
  type ExecutionContext,
} from '@nestjs/common';
import { canCallHttpRoute, logger, routeKeysOf, type QuetzalRole } from '@quetzal/core';
import type { AuthContext } from '../middlewares/jwt-auth.middleware';
import type { HttpRegistry } from './http-policies';

const ROLES: readonly QuetzalRole[] = ['owner', 'admin', 'creator', 'learner', 'guest'];

function estUnRole(valeur: unknown): valeur is QuetzalRole {
  return ROLES.some((role) => role === valeur);
}

/**
 * Issue #113. Autorise chaque requête vers une route de module contre
 * `permissions['http:<VERBE> <chemin>']` de son manifeste, comme
 * WsPermissionsGuard le fait pour les messages. Fail closed.
 *
 * L'identité vient du JWT vérifié par JwtAuthMiddleware. Une requête sans
 * jeton vaut un invité : un `<img>` sur le téléphone d'un élève n'en porte
 * aucun. Les routes de la plateforme (santé, jeton invité) n'ont pas de
 * matrice de module et ne passent pas par ici.
 */
@Injectable()
export class HttpPermissionsGuard implements CanActivate {
  constructor(private readonly registry: HttpRegistry) {}

  canActivate(context: ExecutionContext): boolean {
    if (context.getType() !== 'http') return true;

    const controller = context.getClass();
    const permissions = this.registry.permissions(controller);
    if (permissions === null) return true;

    const auth = context.switchToHttp().getRequest<{ authContext?: AuthContext }>().authContext;
    const role = estUnRole(auth?.role) ? auth.role : undefined;
    const keys = routeKeysOf(controller, context.getHandler());
    if (canCallHttpRoute(permissions, keys, role)) return true;

    logger.warn({ routes: keys, role: auth?.role ?? null }, 'http route refused');
    // Sans identité, se connecter peut suffire ; identifié, rien n'y changera.
    throw auth === undefined ? new UnauthorizedException() : new ForbiddenException();
  }
}
