import { createRemoteJWKSet, jwtVerify } from 'jose';
import { verifyGuestToken, type HandshakeVerifiers, type UserTokenClaims } from '@quetzal/core';
import { jwksUrl } from '../auth/jwks-url.js';
import { roleOf } from '../auth/role-of.js';
import { claimsFromPayload } from './claims-from-payload.js';

let jwks: ReturnType<typeof createRemoteJWKSet> | null = null;

function getJwks(): ReturnType<typeof createRemoteJWKSet> {
  if (!jwks) {
    const hostUrl = process.env['HOST_URL'] ?? 'http://localhost:3000';
    jwks = createRemoteJWKSet(jwksUrl(hostUrl), { cooldownDuration: 30_000, cacheMaxAge: 24 * 3600_000 });
  }
  return jwks;
}

export const handshakeVerifiers: HandshakeVerifiers = {
  async verifyUserToken(token: string): Promise<UserTokenClaims> {
    const { payload } = await jwtVerify(token, getJwks());
    const claims = claimsFromPayload(payload);
    return { ...claims, role: await roleOf(claims.userId, claims.tenantId) };
  },
  verifyGuestToken,
};
