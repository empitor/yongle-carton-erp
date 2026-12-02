import { rows } from '../schema/rows.js';
import { z } from 'zod';
import { accountRequestKinds } from '../shared/index.js';
import {
  financePermissions,
  permissionNames,
  userRoles,
  type AccountLevel,
  type Permission,
  type UserRole,
} from '../../core/shared/index.js';
import { parseStoredJson } from '../../core/server/index.js';

/**
 * 账号库的行校验，以及账号级别和权限的对应关系（级别、角色的取值在 modules/core/shared/accounts.ts）。
 * 读写账号、会话、登录都在 auth.ts 的 AuthManager。
 */

/** 账号库 users 的一行：角色按取值校验 */
const userRow = rows.users.extend({ role: z.enum(userRoles) });
/** 读账号库用到的几种行（auth.ts、login-route.ts、账号接口） */
export const accountRows = {
  user: userRow,
  sessionRow: rows.auth_sessions.pick({ user_id: true, expires: true }),
  credentialRow: userRow.pick({ salt: true, password_hash: true }),
  userIdRow: userRow.pick({ id: true }),
  userNameRow: userRow.pick({ name: true }),
  userStateRow: userRow.pick({ id: true, disabled_at: true }),
  request: rows.account_requests,
  accountListRow: userRow.pick({ id: true, name: true, role: true, permissions: true, disabled_at: true }),
  sessionUserRow: userRow.pick({ name: true, permissions: true, role: true, disabled_at: true, must_change_password: true }),
  requestIdRow: rows.account_requests.pick({ id: true }),
  /** 申请和找回密码的列表：种类只有这两种（建表有同样的 CHECK）；LEFT JOIN 出来的账号编号没有同名账号时是空 */
  requestListRow: rows.account_requests
    .pick({ id: true, name: true, note: true, client: true, created_at: true })
    .extend({ kind: z.enum(accountRequestKinds), user_id: userRow.shape.id.nullable() }),
};
/** 账号级别映射到现有的角色和权限：只读账号没有写权限，各业务服务的校验自然拒绝。 */
export const levelGrant: Record<AccountLevel, { role: UserRole; permissions: Permission[] }> = {
  admin: { role: 'super_admin', permissions: ['business:edit', 'import:execute', 'import:restore'] },
  staff: { role: 'admin', permissions: ['business:edit', 'import:execute'] },
  viewer: { role: 'admin', permissions: [] },
  finance: { role: 'admin', permissions: ['business:edit', 'finance:view', 'finance:edit', 'finance:approve', 'finance:close'] },
  cashier: { role: 'admin', permissions: ['finance:view', 'finance:cash'] },
};
/** 从库里存的角色和权限认回账号级别 */
export function accountLevel(role: string, permissions: readonly Permission[]): AccountLevel {
  if (role !== 'super_admin' && permissions.includes('finance:close')) return 'finance';
  if (role !== 'super_admin' && permissions.includes('finance:cash')) return 'cashier';
  return role === 'super_admin' ? 'admin' : permissions.includes('business:edit') ? 'staff' : 'viewer';
}
const storedPermissions = z.array(z.enum(permissionNames));
/** 库里存的权限（JSON 文字的字符串数组）：只认权限名单里的，名单外的按库里数据不对报出来 */
export const permissionList = (encoded: string) => parseStoredJson(storedPermissions, encoded, 'users.permissions');
/** 库里存的权限（JSON 文字）转成账号实际有的权限：超级管理员另外带上全部财务权限 */
export function accountPermissions(role: string, encoded: string): Permission[] {
  const permissions = permissionList(encoded);
  return role === 'super_admin' ? [...new Set([...permissions, ...financePermissions])] : permissions;
}
