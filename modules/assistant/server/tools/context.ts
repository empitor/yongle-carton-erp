// 只管：助手这边的工具上下文和几种工具写法。上下文就是基础 toolKit 的形状：业务库、服务（建助手时给的 ToolServices
// 加上助手自己配的收件箱那两样和查删改影响）、外壳；流程类工具另带这一轮的会话（基础的 ToolConversation），
// 服务里再加助手自己的部件（改提示词、记忆、会话、备份）。业务模块的服务不放进上下文，各模块的工具按库自己建。
// 写法（readTool、planTool、toolSpec、workflowTool）是基础的 makers 绑上这两种上下文；另有只有助手用的几个小件（收件箱服务、记录模块）。
import type { Store } from '../../../core/server/index.js';
import type { Actor, Deployment, ProblemLog } from '../../../core/server/index.js';
import type { systemForAssistant } from '../../../system/server/index.js';
import { toolKit } from '../../../core/server/index.js';
import type { adminForAssistant } from '../../../admin/server/index.js';
import type { AiSettings } from '../../../ai/server/index.js';
import { importForAssistant } from '../../../import/server/index.js';
import type { ImportFailureRecord } from '../../../import/shared/index.js';
import { inboxForAssistant } from '../../../inbox/server/index.js';
import type { BotState } from '../../../inbox/shared/index.js';
import type { AssistantApi } from '../../shared/index.js';
import type { AssistantPromptEdit } from '../prompt-edit.js';
import type { AssistantToolRegistry } from '../tool-registry.js';
import type { AssistantConversations } from '../conversation.js';
import type { AssistantExtraTools } from '../extra-tools.js';

/** 收件箱的导入记录读法：和页面的路由一样用识别导入的（importForAssistant），转订单（AI）的收件也看得到建出的订单 */
export const inboxRecords = (store: Store) => importForAssistant.importRecords(store);
/**
 * 识别导入的命令读一条收件、转进 AI 导入时用的收件（收件箱的工具在收件箱模块，经 inboxForAssistant.items）：带上导入记录读法；
 * 账号读法必须给，处理人的编号由收件箱换成名字（和 server/app.ts 给收件箱路由的是同一个账号对象）。
 */
export const inboxService = (store: Store, accounts: ToolServices['accounts']) =>
  inboxForAssistant.items(store, { records: inboxRecords(store), accounts });
/** 失败原因、出错原因最多给几个字 */
export const REASON_CHARS = 300;
/** 记录模块（records.* 的 module，raw_inventory 这一套；插座 adminForAssistant 的 recordModules） */
export type Module = (typeof adminForAssistant.recordModules.names)[number];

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
  ai: AiSettings;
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
/**
 * 识别导入的命令要的服务（插座 importForAssistant 定的）；识别导入总入口另要数据管理工具（插座 adminForAssistant）、
 * 收件箱转进 AI 导入（插座 inboxForAssistant）用的几样，和助手自己读识别失败记录的 failures（tools/ai-status.ts）
 */
type ImportNeeds = Parameters<(typeof importForAssistant)['taskView']>[0] & {
  imports: AdminNeeds['imports'] & InboxImportUpload & {
    failures(workspaceId?: string, offset?: number): { items: ImportFailureRecord[]; total: number; offset: number; limit: number };
  };
};
/** 收件箱转进 AI 导入要的识别导入总入口（插座 inboxForAssistant 的 toImport 写的） */
type InboxImportUpload = Parameters<ReturnType<(typeof inboxForAssistant)['items']>['toImport']>[3];
/** 收件箱工具要的服务（插座 inboxForAssistant 写的） */
type InboxNeeds = Parameters<NonNullable<(typeof inboxForAssistant)['tools'][number]['commit']>>[0]['services'];
/** 数据管理工具要的服务（插座 adminForAssistant 写的）：识别导入总入口（ToolServices 里有）和查删改影响 */
type AdminNeeds = Parameters<NonNullable<(typeof adminForAssistant)['tools'][number]['commit']>>[0]['services'];
/**
 * 工具拿到的服务：建助手时给的，加上助手拼上下文时自己配的收件箱那两样（导入记录读法、从收件新建订单）
 * 和数据管理要的查删改影响（业务总览的 recordContext；tools.ts 配）
 */
export type ContextServices = ToolServices & Pick<InboxNeeds, 'inbox'> & Pick<AdminNeeds, 'recordContext'>;
/** 助手这边读、写工具拿到的东西 */
export type ToolContext = toolKit.ToolContext<ContextServices>;
/**
 * 助手自己的流程类命令（改提示词、记忆、删聊天记录、马上备份）要的部件：对话层这一轮给（AssistantManager 上的同名成员），
 * 放进流程类工具拿到的服务的 assistant
 */
export type AssistantParts = {
  readonly promptEdit: AssistantPromptEdit;
  readonly registry: Pick<AssistantToolRegistry, 'memory'>;
  readonly conversations: AssistantConversations;
  readonly extras: AssistantExtraTools;
};
/** 一轮回复推给页面的事件：只有接口表里的那一份（modules/assistant/shared/assistant-api.ts 的 ChatEvents） */
type ChatEvents = AssistantApi['POST /assistant/threads/:id/chat']['events'];
/**
 * 推一条回复事件：按 ChatEvents 收紧，名字或数据对不上编译报错。对话层自己发的、交给工具的（会话的 emit）都是它；
 * 业务模块的工具在各自插座里写推哪几种，拼工具目录时编译器核对这里收得下
 */
export type ChatEmit = toolKit.ToolEmit<ChatEvents>;
/** 流程类工具拿到的：服务再加助手自己的部件，外加这一轮的会话（基础的 ToolConversation，emit 是 ChatEmit） */
export type WorkflowToolContext = toolKit.InConversation<toolKit.ToolContext<ContextServices & { assistant: AssistantParts }>, ChatEvents>;
/** 助手目录里的一条工具、校验过的一次调用（基础的形状绑上助手的两种上下文） */
export type ToolDefinition = toolKit.ToolDefinition<ToolContext, WorkflowToolContext>;
export type CheckedCall = toolKit.CheckedCall<ToolContext, WorkflowToolContext>;
export const { readTool, planTool, toolSpec, workflowTool } = toolKit.makers<ToolContext, WorkflowToolContext>();
