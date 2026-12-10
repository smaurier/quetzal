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

export type ResoudreLeRole = (userId: string, tenantId: string | null) => Promise<string | undefined>;

/**
 * Issue #113. Autorise chaque requête vers une route de module contre
 * `permissions['http:<VERBE> <chemin>']` de son manifeste, comme
 * WsPermissionsGuard le fait pour les messages. Fail closed.
 *
 * L'identité vient du JWT vérifié par JwtAuthMiddleware, mais ⛔ PAS le rôle :
 * le JWT de Better-Auth n'en porte aucun (mesuré). Il est lu en base, comme au
 * handshake WebSocket, et seulement pour une route de module. Une requête sans
 * jeton vaut un invité : un `<img>` sur le téléphone d'un élève n'en porte
 * aucun. Les routes de la plateforme (santé, jeton invité) n'ont pas de
 * matrice de module et ne passent pas par ici.
 */
@Injectable()
export class HttpPermissionsGuard implements CanActivate {
  constructor(
    private readonly registry: HttpRegistry,
    private readonly resoudreLeRole: ResoudreLeRole) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    if (context.getType() !== 'http') return true;

    const controller = context.getClass();
    const permissions = this.registry.permissions(controller);
    if (permissions === null) return true;

    const auth = context.switchToHttp().getRequest<{ authContext?: AuthContext }>().authContext;
    const enBase = auth === undefined ? undefined : await this.resoudreLeRole(auth.userId, auth.tenantId);
    const role = estUnRole(enBase) ? enBase : undefined;
    const keys = routeKeysOf(controller, context.getHandler());
    if (canCallHttpRoute(permissions, keys, role)) return true;

    logger.warn({ routes: keys, role: enBase ?? null }, 'http route refused');
    // Sans identité, se connecter peut suffire ; identifié, rien n'y changera.
    throw auth === undefined ? new UnauthorizedException() : new ForbiddenException();
  }
}
