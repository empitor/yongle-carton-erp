// 只管：助手这边的工具上下文和几种工具写法。上下文是基础 toolKit 的形状（业务库、建助手时给的服务 ToolServices 加上助手自己配的收件箱那两样、外壳）
// 加上采购库存、单据流转、识别导入三个服务；流程类工具另带这一轮的会话（基础的 ToolConversation）和对话层的部件（own）。
// 写法（readTool、planTool、toolSpec、workflowTool）是基础的 makers 绑上这两种上下文；另有只有助手用的几个小件（收件箱服务、本机或超级管理员）。
import type { Store } from '../../../core/server/index.js';
import type { Actor, Deployment, ProblemLog } from '../../../core/server/index.js';
import type { systemForAssistant } from '../../../system/server/index.js';
import { canEnterSuperMode, requireLocalAdministrator, toolKit } from '../../../core/server/index.js';
import type { AiSettingsManager } from '../../../ai/server/index.js';
import type { OperationsService } from '../../../operations/server/index.js';
import type { FlowService } from '../../../flow/server/index.js';
import { ImportManager } from '../../../import/server/index.js';
import type { importForAssistant } from '../../../import/server/index.js';
import { InboxService, type inboxForAssistant } from '../../../inbox/server/index.js';
import type { BotState } from '../../../inbox/shared/index.js';
import type { ChatServices } from '../chat/run-state.js';

/** 收件箱的导入记录读法：和页面的路由一样用识别导入的，转订单（AI）的收件也看得到建出的订单 */
export const inboxRecords = (store: Store) => ImportManager.importRecords(store);
/**
 * 订单导入和卡片读一条收件时用它建（收件箱的工具在收件箱模块）：带上导入记录读法；
 * 账号读法必须给，处理人的编号由 InboxService 换成名字（和 server/app.ts 给收件箱路由的是同一个账号对象）。
 */
export const inboxService = (store: Store, accounts: ToolServices['accounts']) =>
  new InboxService(store, inboxRecords(store), accounts);
/** 失败原因、出错原因最多给几个字 */
export const REASON_CHARS = 300;
/** 按字段名读的记录（各模块字段不同，没有的字段是 undefined） */
export type Fields = Readonly<Record<string, unknown>>;
export const isFields = (v: unknown): v is Fields => typeof v === 'object' && v !== null;
/** 明细这类对象列表：不是列表算空的 */
export const fieldList = (v: unknown): Fields[] => (Array.isArray(v) ? v.filter(isFields) : []);

/** 装配传入账号模块的只读查询，助手只接收展示所需的字段。 */
type LoginRecords = (
  who: Actor | null | undefined,
  filter: { from?: string; to?: string; account?: string; event?: string; limit: number; offset: number },
) => { total: number; more: boolean; items: { time: string; account: string; event: string; target?: string }[] };
/**
 * 建助手时一次给全的只读服务（AssistantManager 的依赖对象，装配在 server/index.ts）：AI 设置、账号、登录记录、
 * 机器人设置和连接状态、部署方式（null 是本机运行）、助手自己的工具注册表，
 * 以及基础模块的出错记录，系统资料的工具要的运行日志、读代码的范围（从它的插座取）。都是别的模块现成的对象，这里只写用到的几个方法。
 * 另有识别导入的命令要的（ImportNeeds，插座 importForAssistant 定的）：识别导入总入口、正式导入、到货识别（建助手时给），
 * 这一轮的模型用量（对话里才有）、正在识别的任务和转进识别导入的收件（建助手时助手自己建）。
 */
export type ToolServices = SystemNeeds & ImportNeeds & {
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
  problems: ProblemLog;
};
/** 系统资料的工具要用工具的一方给的服务：从插座 systemForAssistant 的工具读法上取 */
type SystemNeeds = Parameters<
  NonNullable<ReturnType<(typeof systemForAssistant)['tools'][number]['check']>['read']>
>[0]['services'];
/** 识别导入的命令要的服务（插座 importForAssistant 定的） */
type ImportNeeds = Parameters<(typeof importForAssistant)['taskView']>[0];
/** 收件箱工具要的服务（插座 inboxForAssistant 写的） */
type InboxNeeds = Parameters<NonNullable<(typeof inboxForAssistant)['tools'][number]['commit']>>[0]['services'];
/** 工具拿到的服务：建助手时给的，加上助手拼上下文时自己配的收件箱那两样（导入记录读法、从收件新建订单；tools.ts 配） */
export type ContextServices = ToolServices & Pick<InboxNeeds, 'inbox'>;
/** 助手这边读、写工具拿到的东西 */
export type ToolContext = toolKit.ToolContext<ContextServices> & {
  ops: OperationsService;
  flow: FlowService;
  imports: ImportManager;
};
/**
 * 流程类工具拿到的：再加这一轮的会话（基础的 ToolConversation）
 * 和对话层的部件 own（唛头收件箱、提示词、会话、记忆这些还在助手里的执行）。
 */
export type WorkflowToolContext = ToolContext & { conversation: toolKit.ToolConversation; own: ChatServices };
/** 助手目录里的一条工具、校验过的一次调用（基础的形状绑上助手的两种上下文） */
export type ToolDefinition = toolKit.ToolDefinition<ToolContext, WorkflowToolContext>;
export type CheckedCall = toolKit.CheckedCall<ToolContext, WorkflowToolContext>;
export const { readTool, planTool, toolSpec, workflowTool } = toolKit.makers<ToolContext, WorkflowToolContext>();

/** 本机专用的只读工具：本机最高管理员，或从域名访问的超级管理员账号（用户 2026-11-13 定：只读的放开，写入仍只限本机）。 */
export function requireLocalOrSuperAdmin(who: Actor | null | undefined) {
  return who && canEnterSuperMode(who) ? who : requireLocalAdministrator(who);
}
