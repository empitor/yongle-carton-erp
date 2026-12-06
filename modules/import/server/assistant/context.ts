// 只管：交给助手的识别导入命令（插座 importForAssistant）拿到的上下文、订单导入一次调用的现场和几样共用的参数。
// 命令的定义在 order-tools.ts、arrival-tool.ts；订单导入各步在 order-*.ts。
import { z } from 'zod';
import { toolKit } from '../../../core/server/index.js';
import type { Actor, Store } from '../../../core/server/index.js';
import { pageParams } from '../../../core/shared/index.js';
import { recognitionModes } from '../../shared/index.js';
import type { ImportExecutionService } from '../import-execution.js';
import type { ImportManager } from '../manager.js';
import type { ReceiptAi } from '../receipt-ai.js';
import type { ImportEvents, ImportNeeds, InboxForImport } from '../sockets/import-for-assistant.js';

/**
 * 识别导入自己的几样（插座类型的 Own）：识别导入总入口、正式导入、到货识别（建助手时给的，助手原样转交），
 * 这一轮记模型用量的（对话里才有）
 */
export type ImportOwn = {
  imports: ImportManager;
  execution: ImportExecutionService;
  receiptAi: ReceiptAi;
  onUsage?: Parameters<ImportManager['analyze']>[4];
};
/** 命令拿到的服务：上面几样，加正在识别的任务、收件箱 */
export type ImportServices = ImportNeeds<ImportOwn>;
/** 命令拿到的上下文（基础 toolKit 的形状）；流程类另带这一轮的会话 */
export type ImportToolContext = toolKit.ToolContext<ImportServices>;
export type ImportWorkflowContext = toolKit.InConversation<ImportToolContext, ImportEvents>;
export const { workflowTool } = toolKit.makers<ImportToolContext, ImportWorkflowContext>();

/** 一次识别最多几份订单文件 */
export const MAX_ORDER_ATTACHMENTS = 6;
/** 识别成哪一类：客户订单或供应商到货单，省略是客户订单 */
export const recognitionType = z.enum(recognitionModes).default('order');
/** order_import.from_inbox 的参数；执行时（order-intake.ts 的 fromInbox）按同一份结构取值 */
export const fromInboxArgs = z.strictObject({
  inboxId: toolKit.positive,
  expectedVersion: toolKit.positive,
  recognitionType,
});

/** 订单导入各步要的服务：业务库、识别导入总入口、正式导入、这个进程里正在识别的任务、收件箱 */
export type OrderDeps = {
  store: Store;
  imports: ImportManager;
  execution: ImportExecutionService;
  running: Set<string>;
  inbox: InboxForImport;
};
/**
 * 订单导入一次调用的现场：这一轮的会话，加上谁（开头核对身份时拿到的）、页面上正看着的识别工作区、
 * 这次一起导入的几份工作区、这一轮的模型用量
 */
export type OrderCall = toolKit.ToolConversation<ImportEvents> & {
  actor: Actor;
  sourceWorkspaceId?: string;
  batchWorkspaceIds?: string[];
  onUsage?: ImportOwn['onUsage'];
};

export const orderDeps = (ctx: ImportToolContext): OrderDeps => ({
  store: ctx.store,
  imports: ctx.services.imports,
  execution: ctx.services.execution,
  running: ctx.services.orderTasks.running,
  inbox: ctx.services.fromInbox,
});
/** 拼一次调用的现场：actor 是开头核对身份时拿到的；从识别导入页进来时记下那份工作区 */
export const orderCall = (ctx: ImportWorkflowContext, actor: Actor): OrderCall => ({
  ...ctx.conversation,
  actor,
  onUsage: ctx.services.onUsage,
  sourceWorkspaceId: pageParams('ai-import', ctx.conversation.page).workspace,
});
