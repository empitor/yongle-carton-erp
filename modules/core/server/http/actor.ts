import type { AuditSource, Permission, UserRole } from '../../shared/index.js';

/**
 * 通过授权后交给业务和审计的操作人。
 * 账号库和登录在 modules/accounts/server/auth.ts、account-db.ts；本机最高管理员的标记在 local-administrator.ts；角色的取值在 modules/core/shared/accounts.ts。
 */
export type Actor = {
  /**
   * 这次操作从哪个入口来，审计照它记来源（audit.ts）。必填：登录会话生成账号时写页面（auth.ts），
   * 助手、数据管理的入口用 audit.ts 的 viaEntry 换成自己的，服务只把账号往下传。
   */
  source: AuditSource;
  id: string;
  name: string;
  /** 只收权限名单里的名字（modules/core/shared/accounts.ts），写错编译不过 */
  permissions: Permission[];
  role?: UserRole;
  superAdminUntil?: number;
  superAdminMode?: boolean;
  localAdministrator?: boolean;
};
