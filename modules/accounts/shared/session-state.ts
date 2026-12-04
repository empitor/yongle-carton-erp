import { z } from 'zod';
import { accountLevels, permissionNames, userRoles } from '../../core/shared/index.js';

/** 客户端需要的会话字段。网关错误页或不认识的权限不当作有效会话。 */
const sessionState = z.object({
  configured: z.boolean(),
  deploymentMode: z.boolean().optional(),
  proxyAccess: z.boolean().optional(),
  filing: z.object({ icp: z.string().optional(), police: z.string().optional() }).optional(),
  actor: z.object({
    id: z.string(),
    name: z.string(),
    permissions: z.array(z.enum(permissionNames)),
    role: z.enum(userRoles).optional(),
    superAdminMode: z.boolean().optional(),
    superAdminUntil: z.number().optional(),
    localAdministrator: z.boolean().optional(),
    mustChangePassword: z.boolean().optional(),
  }).nullable(),
  csrf: z.string(),
  level: z.enum(accountLevels).optional(),
  pendingRequests: z.number().optional(),
});

export type SessionState = z.output<typeof sessionState>;
export function parseSession(body: unknown): SessionState | null {
  const parsed = sessionState.safeParse(body);
  return parsed.success ? parsed.data : null;
}
