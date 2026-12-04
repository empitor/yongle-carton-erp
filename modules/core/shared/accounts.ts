/**
 * 没登录时的说法，全站一句：服务端没登录一律抛它（401、代码 authentication，
 * modules/core/server/http/permissions.ts 的 requireSignedIn），前端本地没登录状态不发请求时也说它。
 */
export const signedOutMessage = '请先登录账号。';

/** 账号的角色（账号库 users.role，建表有同样的 CHECK） */
export const userRoles = ['admin', 'super_admin'] as const;
export type UserRole = (typeof userRoles)[number];

/**
 * 账号的全部权限名（账号库 users.permissions 只存这几个，各级别有哪几项见 modules/accounts/server/account-db.ts 的 levelGrant）。
 * 查权限（requirePermission、financeActor、登录状态里的 permissions）只收这里的名字，写错编译不过。超级管理员默认带全部财务权限。
 */
export const permissionNames = [
  'business:edit',
  'import:execute',
  'finance:view',
  'finance:edit',
  'finance:approve',
  'finance:cash',
  'finance:close',
] as const;
export type Permission = (typeof permissionNames)[number];
export type FinancePermission = Extract<Permission, `finance:${string}`>;
export const financePermissions = permissionNames.filter((p): p is FinancePermission => p.startsWith('finance:'));

/** 账号级别：建号、改级别时选的，库里存成角色和权限（modules/accounts/server/account-db.ts 的 levelGrant 对应、accountLevel 认回） */
export const accountLevels = ['admin', 'staff', 'viewer', 'finance', 'cashier'] as const;
export type AccountLevel = (typeof accountLevels)[number];
/** 级别的叫法：账号页、右上角、助手查账号（accounts.list）都用这一份 */
export const accountLevelNames: Record<AccountLevel, string> = {
  admin: '管理员',
  staff: '业务人员',
  viewer: '只读',
  finance: '财务',
  cashier: '出纳',
};
