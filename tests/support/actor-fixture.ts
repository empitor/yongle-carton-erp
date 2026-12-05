// 测试里造账号：Actor.source 必填（modules/core/server/http/actor.ts），和登录会话一样记成从页面来；
// 要测助手、数据管理入口的，拿到后用 modules/core/server/records/audit.ts 的 viaEntry 换。
// 只造身份，不引任何业务模块和助手：借一个账号的测试不用为此加载别的东西。
import type { Actor } from '../../modules/core/server/index.js';
import { AUDIT_SOURCE } from '../../modules/core/shared/index.js';
import type { Permission } from '../../modules/core/shared/index.js';

/** 一套权限：只收权限名单里的名字（modules/core/shared/accounts.ts），写错编译不过；放进 { ...actor, permissions: grant(...) } */
export const grant = (...names: Permission[]) => names;

/** 没有账号的账号读法：不看处理人名字的测试给收件箱用（读到处理过的收件，处理人一律是“已删除的账号”） */
export const noAccounts = { listAccounts: () => [] };

export const pageActor = <T extends Omit<Actor, 'source'>>(fields: T): T & Pick<Actor, 'source'> => ({
  source: AUDIT_SOURCE.page,
  ...fields,
});

/** 一个能改业务的虚构管理员（助手测试默认用它说话、点确认） */
export const actor = pageActor({
  id: 'fictional-assistant-user',
  name: '虚构AI验收',
  permissions: ['business:edit'],
  role: 'admin' as const,
});
/** 同一个人进了超级管理员模式（两分钟内有效，每次调用按当时的时间算） */
export const superActor = () => ({
  ...actor,
  role: 'super_admin' as const,
  superAdminMode: true,
  superAdminUntil: Date.now() + 120000,
});
