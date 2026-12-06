// 会话里的订单导入任务：任务记录的存取（存在会话的一格 orderWorkflow 里，格子由助手给）、对外视图、选中当前任务、
// 通知页面、读回最新识别结果。
import { z } from 'zod';
import { AppError, requirePermission } from '../../../core/server/index.js';
import type { toolKit } from '../../../core/server/index.js';
import { pageHref } from '../../../core/shared/index.js';
import { salesForImport } from '../../../sales/server/index.js';
import { orderDraftSchema, type ImportPreview, type OrderDraft } from '../../shared/index.js';
import { matchDraft } from '../matching.js';
import type { OrderTaskView } from '../sockets/import-for-assistant.js';
import type { ImportServices, OrderCall, OrderDeps } from './context.js';

/** 识别结果给助手看时，客户、产品候选各最多列几个 */
const CANDIDATES_SHOWN = 20;
/** 任务存在会话的哪一格（assistant_threads.document 的 orderWorkflow） */
const SLOT = 'orderWorkflow';

/** 卡片和核对要读的那几项：预览摘要，方案里的来源版本、客户、产品、明细、合计、提醒和同名确认 */
const previewShape = z.looseObject({
  previewDigest: z.string(),
  plan: z.looseObject({
    source: z.looseObject({ revision: z.number() }),
    customer: z.looseObject({ mode: z.enum(['existing', 'new']), name: z.string() }),
    products: z.array(z.looseObject({ mode: z.enum(['existing', 'new']), name: z.string() })),
    order: z.looseObject({ lines: z.array(z.looseObject({})) }),
    total: z.string().nullable(),
    warnings: z.array(z.string()),
    confirmations: z.array(z.looseObject({ line: z.number(), lineId: z.string(), existing: z.array(z.string()) })),
  }),
});
/** 存下来的预览：核对那几项，交出去的是存的那个对象本身（各项和生成它的导入方案同一个样子） */
const storedPreview = z.custom<ImportPreview>((value) => previewShape.safeParse(value).success, '不是订单导入预览');
/** 存下来的识别结果（改识别结果时核对冲突用）：按识别结果的结构核对，交出去的是存的那个对象本身 */
const storedDraft = z.custom<OrderDraft>((value) => orderDraftSchema.safeParse(value).success, '不是订单识别结果');

/**
 * 会话里的一份订单导入任务。存在会话的一格里（assistant_threads.document 的 orderWorkflow，这个文件写），
 * 读的时候按同一份结构核对。
 */
const storedTask = z.object({
  /** 助手上次读到的识别结果（改识别结果时按它核对是不是被别人改过） */
  observed: z.object({ revision: z.number(), draft: storedDraft.nullable() }).optional(),
  recognitionRequest: z.string().optional(),
  focusLine: z.number().optional(),
  id: z.string(),
  attachmentId: z.string().optional(),
  /** 经用户确认从收件箱转进这次对话的 */
  fromInbox: z.literal(true).optional(),
  fileName: z.string(),
  fileHash: z.string(),
  workspaceId: z.string(),
  state: z.string(),
  error: z.string().optional(),
  preview: storedPreview.optional(),
  previewRequest: z.string().optional(),
  previewRevision: z.number().optional(),
  result: z.object({ orderId: z.number(), orderNumber: z.string() }).optional(),
  updatedAt: z.string(),
});
const storedWorkflow = z.object({ activeId: z.string().optional(), tasks: z.array(storedTask) });
export type Task = z.output<typeof storedTask>;
/** 任务存下来的状态只会是这几种（taskView 另外算出给人看的 interrupted、missing，不存） */
export const taskStates = ['uploaded', 'recognizing', 'failed', 'needs_review', 'awaiting_confirmation', 'imported'] as const;
export type TaskState = (typeof taskStates)[number];
export type WorkflowState = z.output<typeof storedWorkflow>;
/** 会话的一格（只读的那一半）：读视图时用 */
type ReadSlot = (name: string) => Pick<toolKit.ToolSlot, 'where' | 'read'>;

/** 存任务的那一格在哪（写进“库里的数据不对”的报错） */
export const tasksWhere = (slot: ReadSlot) => slot(SLOT).where;
/** 这个会话的订单任务；没存过是空的 */
export const readTasks = (slot: ReadSlot): WorkflowState => slot(SLOT).read(storedWorkflow) ?? { tasks: [] };
/** 整份存回会话（先核对身份） */
export const saveTasks = (ctx: Pick<toolKit.ToolConversation, 'slot'>, state: WorkflowState) => ctx.slot(SLOT).write(state);

/** 会话页的识别任务：正式导入过的、原工作区没了的、识别中断的照现在的情况写 */
export function taskView(services: ImportServices, slot: ReadSlot): { activeId?: string; tasks: OrderTaskView[] } {
  const state = readTasks(slot);
  return {
    ...state,
    tasks: state.tasks.map((t) => {
      const { observed: _observed, ...publicTask } = t;
      try {
        const w = services.imports.get(t.workspaceId);
        if (w.imported && !w.imported.historical)
          return {
            ...publicTask,
            preview: undefined,
            previewRequest: undefined,
            state: 'imported',
            result: { orderId: w.imported.orderId, orderNumber: w.imported.orderNumber },
            error: undefined,
          };
      } catch {
        // 工作区读不出来（删掉了、移走了）：这份任务照实标成“原工作区已移除”，别的任务照常显示
        return {
          ...publicTask,
          state: 'missing',
          error: '原工作区已移除，正式业务及聊天附件不受影响。',
        };
      }
      return t.state === 'recognizing' &&
        !services.orderTasks.running.has(t.id) &&
        !services.imports.isBusy(t.workspaceId)
        ? {
            ...publicTask,
            state: 'interrupted',
            error: '上次识别已中断，原件和旧识别结果保留；可明确要求重试。',
          }
        : publicTask;
    }),
  };
}
export function selectedTask(ctx: toolKit.ToolConversation, taskId?: string) {
  requirePermission(ctx.check(), 'business:edit');
  const state = readTasks(ctx.slot),
    task = state.tasks.find((t) => t.id === (taskId || state.activeId));
  if (!task) throw new AppError('当前会话尚未关联该订单任务，请先上传并要求识别订单。', 404);
  return { state, task };
}
/** 这份识别任务是不是这次对话里用户自己交来的：在这次对话里上传后识别的（带附件编号），或经确认从收件箱转来的。关联进来的别人的工作区不算。 */
export function ownTask(ctx: toolKit.ToolConversation, taskId?: string) {
  const { task } = selectedTask(ctx, taskId);
  return !!task.attachmentId || !!task.fromInbox;
}
export function notifyTask(ctx: OrderCall, task: Task, navigate = false) {
  ctx.emit('effect', {
    type: navigate ? 'navigate' : 'workspace',
    url: pageHref('ai-import', { workspace: task.workspaceId }),
    workspaceId: task.workspaceId,
    taskId: task.id,
    state: task.state,
  });
}
export function taskResult(wf: OrderDeps, ctx: OrderCall, task: Task) {
  const w = wf.imports.get(task.workspaceId),
    matches = matchDraft(wf.store, w),
    imported = w.imported && !w.imported.historical ? w.imported : null,
    order = imported ? salesForImport.trackedOrder(wf.store, imported.orderId, true) : undefined;
  task.observed = { revision: w.revision, draft: structuredClone(w.draft) };
  const state = readTasks(ctx.slot);
  const saved = state.tasks.find((t) => t.id === task.id);
  if (saved) {
    saved.observed = task.observed;
    saveTasks(ctx, state);
  }
  return {
    task: imported
      ? {
          ...task,
          observed: undefined,
          state: 'imported',
          preview: undefined,
          previewRequest: undefined,
          result: { orderId: imported.orderId, orderNumber: imported.orderNumber },
        }
      : { ...task, observed: undefined },
    ...(imported ? { order, previewIsHistorical: true } : {}),
    executionReceipt: wf.execution.receipt(w.id, ctx.check()),
    workspace: {
      mode: w.mode,
      id: w.id,
      revision: w.revision,
      fileName: w.fileName,
      draft: w.draft,
      evaluation: w.evaluation,
      mapping: w.mapping,
      changes: w.changes,
      imported: w.imported,
    },
    matches: {
      customerCandidates: matches.customerCandidates.slice(0, CANDIDATES_SHOWN),
      productCandidates: Object.fromEntries(
        Object.entries(matches.productCandidates).map(([id, c]) => [id, c.slice(0, CANDIDATES_SHOWN)]),
      ),
    },
    url: pageHref('ai-import', { workspace: w.id }),
    message:
      task.state === 'imported'
        ? '该订单已正式导入，未重复创建。'
        : task.error ||
          '已读取最新识别结果及核验数据。',
  };
}
