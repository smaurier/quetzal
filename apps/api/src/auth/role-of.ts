import { rootPrisma } from '@quetzal/db';

/**
 * The Better-Auth JWT carries no role (the organization plugin has no
 * synchronous member lookup), so the role is read from the membership: once per
 * connection for a socket, once per module request for HTTP (#113).
 */
export async function roleOf(userId: string, tenantId: string | null): Promise<string | undefined> {
  if (!tenantId) return undefined;
  const member = await rootPrisma.member.findFirst({
    where: { userId, organizationId: tenantId },
    select: { role: true },
  });
  return member?.role;
}
