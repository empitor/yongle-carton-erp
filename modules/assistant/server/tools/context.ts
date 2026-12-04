// 只管：各业务域工具函数共用的上下文类型（ToolContext、外壳接口 ToolShell、建助手时给的服务 ToolServices、读取时的现场 ReadExtra）
// 和几个小件（要求登录、要求超级管理员、试算回滚、报错、截断、正整数和 UUID 参数、分页、建收件箱服务）。tools/ 下最底层的文件，只引用别的模块的入口和 plan-rules 的类型。
import { z } from 'zod';
import type { Store } from '../../../core/server/index.js';
import type { Actor, Deployment, ProblemLog } from '../../../core/server/index.js';
import type { RunLog, SourceScope } from '../../../system/server/index.js';
import { AppError, canEnterSuperMode, requireLocalAdministrator } from '../../../core/server/index.js';
import type { AiSettingsManager } from '../../../ai/server/index.js';
import type { OperationsService } from '../../../operations/server/index.js';
import type { FlowService } from '../../../flow/server/index.js';
import { ImportManager } from '../../../import/server/index.js';
import { InboxService } from '../../../inbox/server/index.js';
import type { BotState } from '../../../inbox/shared/index.js';
import type { ToolPlan } from '../plan-rules.js';

export const fail = (message: string): never => {
  throw new AppError(message);
};
export const positive = z.number().int().positive();
/** 助手读写收件箱都用它建：和页面的路由一样带上识别导入的导入记录读法，转订单（AI）的收件也看得到建出的订单 */
export const inboxService = (store: Store) => new InboxService(store, ImportManager.importRecords(store));
export const uuid = z.uuid();
/** 列表工具共用的分页：默认 20 条，最多 50 条；跳过的条数最多 10 万（查记录一页的条数另定，跳过的条数也是它）。 */
const PAGE_DEFAULT = 20;
const PAGE_MAX = 50;
export const OFFSET_MAX = 100_000;
/** 按“最近几个月”查（概览、查记录）最多几个月 */
export const MONTHS_MAX = 3;
/** 失败原因、出错原因最多给几个字 */
export const REASON_CHARS = 300;
/** 查记录的时间参数：写法交给基础模块核对（2026-11-13 或 2026-11-13T08:00），最短一个日期、最多 30 字 */
const TIME_MIN_CHARS = 10;
const TIME_MAX_CHARS = 30;
export const timeText = z.string().trim().min(TIME_MIN_CHARS).max(TIME_MAX_CHARS);
/** 账号名、操作叫法、章节名这类短的筛选字最多几个字 */
export const SHORT_TEXT_CHARS = 60;
export const paging = {
  limit: z.number().int().min(1).max(PAGE_MAX).default(PAGE_DEFAULT),
  offset: z.number().int().min(0).max(OFFSET_MAX).default(0),
};
/** 流程类卡片存下的参数：要是个对象（chat/tool-step.ts） */
export const objectArgs = z.looseObject({});
/** 方案里存的“哪条记录 + 交给服务的输入”（确认后执行时取出来，输入仍由服务自己核对） */
export const idAndInput = z.object({ id: positive, input: z.unknown() });
/** 按字段名读的记录（各模块字段不同，没有的字段是 undefined） */
export type Fields = Readonly<Record<string, unknown>>;
export const isFields = (v: unknown): v is Fields => typeof v === 'object' && v !== null;
/** 明细这类对象列表：不是列表算空的 */
export const fieldList = (v: unknown): Fields[] => (Array.isArray(v) ? v.filter(isFields) : []);
/** 给模型看的长文字截断，免得一条记录把整个回复撑爆。 */
export const clip = (text: unknown, max = 500) => {
  const s = text == null ? '' : String(text);
  return s.length > max ? s.slice(0, max) + '…（后面还有 ' + (s.length - max) + ' 字）' : s;
};

/**
 * 外壳 AssistantTools（tools.ts）对各业务域露出的三个方法。工具之间互相调用（打开页面带编号调 records.get、
 * 退货方案先读可退数量、批量归档逐条生成方案和逐条执行）都回到外壳，走同样的分派和检查。
 * 只写成接口，tools/ 下的文件就不用引用 tools.ts。
 */
export type ToolShell = {
  read(name: string, raw: unknown, who: Actor | null | undefined, extra?: ReadExtra): unknown;
  prepare(
    tool: string,
    raw: unknown,
    who: Actor | null | undefined,
    binding: string,
    context?: { proxy?: boolean },
  ): ToolPlan;
  commit(plan: ToolPlan, who: Actor | null | undefined, binding: string): unknown;
};
/** 装配传入账号模块的只读查询，助手只接收展示所需的字段。 */
type LoginRecords = (
  who: Actor | null | undefined,
  filter: { from?: string; to?: string; account?: string; event?: string; limit: number; offset: number },
) => { total: number; more: boolean; items: { time: string; account: string; event: string; target?: string }[] };
/**
 * 建助手时一次给全的只读服务（AssistantManager 的依赖对象，装配在 server/index.ts）：AI 设置、账号、登录记录、
 * 机器人设置和连接状态、部署方式（null 是本机运行）、助手自己的工具注册表、识别导入，
 * 以及基础模块的出错记录，系统资料模块的运行日志、读代码的范围。都是别的模块现成的对象，这里只写用到的几个方法。
 */
export type ToolServices = {
  ai: AiSettingsManager;
  accounts: { listAccounts(): { id: string; name: string; level: string; disabled: boolean }[] };
  loginRecords: LoginRecords;
  bots: { views(): { label: string; hasSecret: boolean; enabled: boolean; status: { state: BotState } }[] };
  deployment: Deployment | null;
  registry: {
    view(actor?: Actor | null): {
      tools: { name: string; module: string; enabled: boolean; pluginEnabled: boolean; toolEnabled: boolean; status: string }[];
    };
  };
  imports: ImportManager;
  problems: ProblemLog;
  runLog: RunLog;
  source: SourceScope;
};
/** 各业务域读写函数拿到的东西。 */
export type ToolContext = {
  store: Store;
  ops: OperationsService;
  flow: FlowService;
  imports: ImportManager;
  services: ToolServices;
  tools: ToolShell;
};
/**
 * 读取时的现场（聊天里调用时给）：这一轮的中止信号（用户点停止时取消联网这类慢的读取）；
 * allowedUrl：模型要读的网址对上了哪条用户在这个会话里给过的、或搜索返回过的网址，返回那条原样（web.read 只开这些），对不上是 null；
 * question：用户这一轮的原话（web.search 一起发给搜索接口）。
 */
export type ReadExtra = { signal?: AbortSignal; allowedUrl?: (url: string) => string | null; question?: string };

export function requireActor(actor: Actor | null | undefined) {
  if (!actor) throw new AppError('请先登录管理账号。', 401);
  return actor;
}
/** 超级管理员账号才能看（不要求进超级管理员模式）；别的账号直接说没有权限。what 是要看的东西。 */
export function requireSuperAdmin(who: Actor | null | undefined, what: string) {
  const actor = requireActor(who);
  if (!canEnterSuperMode(actor)) throw new AppError('只有超级管理员能查看' + what + '。', 403, 'permission');
  return actor;
}
/** 本机专用的只读工具：本机最高管理员，或从域名访问的超级管理员账号（用户 2026-11-13 定：只读的放开，写入仍只限本机）。 */
export function requireLocalOrSuperAdmin(who: Actor | null | undefined) {
  return who && canEnterSuperMode(who) ? who : requireLocalAdministrator(who);
}
