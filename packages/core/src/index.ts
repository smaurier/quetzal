export * from './module-contract.js';
export { manifestSchema } from './schemas/manifest.schema.js';
export { tenantStore, getCurrentTenant, tryGetCurrentTenant, type TenantExecutionContext } from './tenant/tenant-context.js';
export { getTenantScopedPrisma } from './tenant/scoped-prisma.js';
export { logger, redactUser } from './logging/logger.js';
export type { Logger } from './logging/logger.js';
export { InProcessEventBus, eventBus } from './event-bus.js';
export { rooms } from './rooms.js';
export { signGuestToken, verifyGuestToken, GuestTokenInvalidError, type GuestTokenPayload, type VerifiedGuestToken } from './guest/guest-token.js';
export { InMemoryGuestRegistry, guestRegistry, type GuestEntry, type GuestRegistry } from './guest/guest-registry.js';
export { InMemoryGuestPolicies, guestPolicies, type GuestPolicies } from './guest/guest-policies.js';
export { admitGuest, type GuestAdmission, type GuestRefusalCode } from './guest/guest-admission.js';
export { TenantScopeViolationError } from '@quetzal/db';
export { DomainError, TenantContextMissingError } from './errors.js';
export { canCallHttpRoute, routeKeysOf, getControllerClasses } from './http/route-permissions.js';
export { resolveSocketIdentity, canEmitWsEvent, WsUnauthenticatedError, type HandshakeAuth, type NamespacePolicy, type HandshakeVerifiers, type SocketIdentity, type UserTokenClaims } from './ws/handshake.js';
export { empreinteDuBuild, VARIABLES_DE_COMMIT, type EnvironnementDeCommit } from './empreinte-du-build.js';
// `apps/api` est en `moduleResolution: Node`, qui ne sait pas lire les
// sous-chemins d `exports` : il ne peut donc pas importer
// `@quetzal/core/images`, que les modules utilisent. L hote qui cable les
// fournisseurs passe par ici.
export { PrismaCardImageStore, IMAGE_REFERENCE_PROVIDERS, IMAGE_MODULE_SLUG } from './images/index.js';
export type { CardImageStore, StoredImage, ImageReferenceProvider } from './images/index.js';
