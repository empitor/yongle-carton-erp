// 只管：数据管理交给助手的工具（插座 adminForAssistant 的 tools）的写法和服务：读、写工具绑好上下文
// （业务库、外壳、工具的一方给的服务 AdminNeeds）；另有只有这些工具用的几个小件（本机或超级管理员、按字段名读记录）。
// 别的模块服务端的东西都经它们交给数据管理的插座取（salesForAdmin、operationsForAdmin、flowForAdmin、lifecycleForAdmin）。
import type { Actor } from '../../../core/server/index.js';
import { canEnterSuperMode, requireLocalAdministrator, toolKit } from '../../../core/server/index.js';
import type { AdminNeeds } from '../sockets/admin-for-assistant.js';
import type { manageWorkspaces } from '../workspace-management.js';

/** 数据管理自己的那几样：识别导入总入口（识别工作区的命令、一键清空用；建助手时给的，助手原样转交） */
export type AdminOwn = { imports: Parameters<typeof manageWorkspaces>[1] };
/** 读、写工具拿到的：业务库、外壳，和工具的一方给的服务 */
export type AdminContext = toolKit.ToolContext<AdminNeeds<AdminOwn>>;
export const { readTool, planTool } = toolKit.makers<AdminContext>();

/** 按字段名读的记录（各模块字段不同，没有的字段是 undefined） */
export type Fields = Readonly<Record<string, unknown>>;
export const isFields = (v: unknown): v is Fields => typeof v === 'object' && v !== null;
/** 明细这类对象列表：不是列表算空的 */
export const fieldList = (v: unknown): Fields[] => (Array.isArray(v) ? v.filter(isFields) : []);

/** 本机专用的只读工具：本机最高管理员，或从域名访问的超级管理员账号（用户 2026-11-13 定：只读的放开，写入仍只限本机）。 */
export function requireLocalOrSuperAdmin(who: Actor | null | undefined) {
  return who && canEnterSuperMode(who) ? who : requireLocalAdministrator(who);
}
