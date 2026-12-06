// 只管：AI 导入（order_import.*）交给助手的命令定义和卡片，和按命令名分派到订单导入各步（order-*.ts）。
// 哪几条、什么情况出卡片由助手的名单定（助手的 chat/workflow-cards.ts、workflow-direct.ts）。
import { z } from 'zod';
import { requirePermission, toolKit } from '../../../core/server/index.js';
import type { Store } from '../../../core/server/index.js';
import { salesForImport } from '../../../sales/server/index.js';
import { DRAFT_NOTE_MAX, DRAFT_VALUE_MAX, fieldLabels, headerFields, lineFields, workspaceEditSchema } from '../../shared/index.js';
import {
  MAX_ORDER_ATTACHMENTS,
  fromInboxArgs,
  orderCall,
  orderDeps,
  recognitionType,
  workflowTool,
  type ImportWorkflowContext,
  type OrderCall,
  type OrderDeps,
} from './context.js';
import { executeImports, importCard } from './order-card.js';
import { onTask } from './order-edits.js';
import { attach, fromInbox, list, start } from './order-intake.js';
import { selectedTask } from './order-tasks.js';
const { positive, uuid } = toolKit;
type CardLine = toolKit.CardLine;
type WorkflowCard = toolKit.WorkflowCard;

/** 表头、明细的字段合在一起（重复的只留一个，先后照旧），给 z.enum 用 */
const [firstField, ...otherFields] = [...new Set([...headerFields, ...lineFields])];
/** 识别结果字段的中文名（按字段名查，查不到写字段名） */
const fieldNames: Record<string, string> = fieldLabels;
/** 收件箱条目的文字在卡片上最多写几个字 */
const INBOX_TEXT_CHARS = 200;
/**
 * 给模型看的修改写法：改表头、改明细合成一个对象（set-line 才带 lineId，field 按 op 用表头或明细的字段），
 * 省掉两份重复结构；每条再按识别结果修改的结构校验，接受的写法和原来一样。
 */
const editOperation = z
  .strictObject({
    op: z.enum(['set-header', 'set-line']),
    lineId: uuid.optional(),
    field: z.enum([firstField, ...otherFields]),
    value: z.string().max(DRAFT_VALUE_MAX).nullable(),
    reason: z.string().max(DRAFT_NOTE_MAX),
  })
  .refine((v) => workspaceEditSchema.shape.operations.element.safeParse(v).success, '改表头不带 lineId、field 用表头字段；改明细要带 lineId、field 用明细字段');
const task = { taskId: uuid.optional() };
/** 一张导入卡片最多几份订单 */
const MAX_IMPORTS_PER_CARD = 6;

/** 卡片上写的产品名、客户名：查不到写编号 */
const productName = (store: Store, id: number | undefined) =>
  (id === undefined ? undefined : salesForImport.records(store).products(true, [id])[0]?.name) ?? '编号 ' + id;
const customerName = (store: Store, id: number) => salesForImport.records(store).customer(id)?.name ?? '编号 ' + id;

/** 入口工具：不需要先有当前任务。 */
const intake = new Map<string, (wf: OrderDeps, args: Record<string, unknown>, ctx: OrderCall) => Promise<unknown>>([
  ['order_import.list', list],
  ['order_import.from_inbox', fromInbox],
  ['order_import.attach', attach],
  ['order_import.start', start],
]);
/** 持久任务只引用原工作区，不另建订单、库存或识别引擎。直接执行拿校验过的参数，人点确认后拿卡片存下来的参数 */
async function call(name: string, raw: unknown, ctx: ImportWorkflowContext): Promise<unknown> {
  const actor = ctx.conversation.check();
  requirePermission(actor, 'business:edit');
  const args = z.record(z.string(), z.unknown()).parse(raw);
  const handler = intake.get(name);
  if (handler) return handler(orderDeps(ctx), args, orderCall(ctx, actor));
  return onTask(orderDeps(ctx), name, args, orderCall(ctx, actor));
}
const viaWorkflow = (name: string) => (ctx: ImportWorkflowContext, args: unknown) => call(name, args, ctx);
/** 只直接执行、不出卡片的几条 */
const direct = <S extends z.ZodType<Record<string, unknown>>>(info: { name: string; description: string; schema: S }) =>
  workflowTool(info, { run: viaWorkflow(info.name) });

/** 动的不是这次对话里交来的识别结果时那张卡片：写明是哪份文件、要改成什么（rowOf：识别结果里这一行是第几行） */
function draftEditCard(
  ctx: ImportWorkflowContext,
  title: string,
  taskId: string | undefined,
  changes: (rowOf: (lineId: string | undefined) => number) => CardLine[],
): WorkflowCard {
  const w = ctx.services.imports.get(selectedTask(ctx.conversation, taskId).task.workspaceId);
  const rowOf = (lineId: string | undefined) => (w.draft?.lines.findIndex((l) => l.id === lineId) ?? -1) + 1;
  return {
    label: title + '：' + w.fileName,
    summary: [{ label: '识别结果', value: w.fileName + '（不是这次对话里交来的）' }, ...changes(rowOf)],
    warnings: ['这份识别结果全员共用，改了别人也会看到。'],
  };
}
/** 改识别结果、匹配档案、撤回修改：直接执行和确认后都走同一个分派；卡片只在动别的识别结果时出（助手的 chat/workflow-cards.ts 的 draftEdit） */
function draftEdit<S extends z.ZodType<Record<string, unknown>>>(
  info: { name: string; description: string; schema: S },
  card: (ctx: ImportWorkflowContext, args: z.output<S>) => WorkflowCard,
) {
  const run = viaWorkflow(info.name);
  return workflowTool(info, { run, card, confirmed: run });
}

/** 按流程先后排（命令目录组内照这个顺序列） */
export const orderImportTools = [
  direct({
    name: 'order_import.list',
    description: '列出识别工作区：要看订单导入页里有哪些工作区（含手工上传的）时用，不识别。',
    schema: z.strictObject({}),
  }),
  workflowTool(
    {
      name: 'order_import.from_inbox',
      description:
        '转进 AI 导入：要把收件箱里的文件交给 AI 导入时用（不识别、不收费）。订单关联到当前任务，要识别接着用 order_import.start；到货单返回 workspaceId，接着用 arrival.recognize；唛头不转，用 marks.add 挂到产品。',
      schema: fromInboxArgs,
    },
    {
      card: (ctx, a) => {
        ctx.conversation.check();
        const item = ctx.services.fromInbox.item(ctx.store, a.inboxId);
        return {
          label: '把收件箱第 ' + a.inboxId + ' 条转进 AI 导入',
          summary: [
            { label: '收件箱条目', value: item.fileName || String(item.text ?? '').slice(0, INBOX_TEXT_CHARS) || '第 ' + a.inboxId + ' 条' },
            { label: '转成', value: a.recognitionType === 'arrival' ? '到货单（还不识别）' : '客户订单（还不识别）' },
          ],
        };
      },
      confirmed: viaWorkflow('order_import.from_inbox'),
    },
  ),
  direct({
    name: 'order_import.attach',
    description:
      '关联工作区：要把已有的销售订单工作区接进当前任务时用（不复制、不识别、不收费），返回最新识别结果和匹配候选。',
    schema: z.strictObject({ workspaceId: uuid }),
  }),
  direct({
    name: 'order_import.start',
    description:
      '识别订单文件：识别会话附件或已在本会话的文件任务（识别要花模型费用）。附件传 attachmentIds，已在本会话的文件任务传 taskIds，都不传时先用当前消息的附件、没有就用当前任务；多份一次传全，不要逐份调；相同文件复用原任务，不重复收费。',
    schema: z.strictObject({
      attachmentIds: z.array(uuid).max(MAX_ORDER_ATTACHMENTS).optional(),
      taskIds: z.array(uuid).max(MAX_ORDER_ATTACHMENTS).optional(),
      recognitionType,
    }),
  }),
  direct({
    name: 'order_import.get',
    description: '读识别结果：要看关联工作区的最新识别结果、金额、匹配候选、预览和错误时用。',
    schema: z.strictObject(task),
  }),
  draftEdit(
    {
      name: 'order_import.edit',
      description: '改识别结果：operations 写 set-header 或 set-line，lineId 来自 order_import.get；不知道的不猜。',
      schema: z.strictObject({
        ...task,
        expectedRevision: z.number().int(),
        operations: z.array(editOperation).min(1).max(100),
      }),
    },
    (ctx, a) =>
      draftEditCard(ctx, '改识别结果', a.taskId, (rowOf) =>
        a.operations.map((op) => ({
          label: (op.op === 'set-header' ? '表头 ' : '第 ' + rowOf(op.lineId) + ' 行 ') + (fieldNames[op.field] ?? op.field),
          value: '改成 ' + (op.value ?? '空'),
        })),
      ),
  ),
  draftEdit(
    {
      name: 'order_import.match',
      description:
        '匹配档案：要给识别结果配客户和产品时用。不传参数按名称和历史订单自动匹配，模糊的返回差异让人核对；也可指定 customerId，或 line（从 1 起）配 productId/productCode。不凭相似型号猜。',
      schema: z.strictObject({
        ...task,
        customerId: positive.optional(),
        line: positive.optional(),
        productId: positive.optional(),
        productCode: z.string().min(1).max(100).optional(),
        createNew: z.boolean().optional(),
      }),
    },
    (ctx, a) =>
      draftEditCard(ctx, '给识别结果匹配档案', a.taskId, () =>
        a.customerId
          ? [{ label: '客户', value: '配成 ' + customerName(ctx.store, a.customerId) }]
          : a.line
            ? [{ label: '第 ' + a.line + ' 行产品', value: a.createNew ? '新建档案' : '配成 ' + (a.productCode ?? productName(ctx.store, a.productId)) }]
            : [{ label: '客户', value: a.createNew ? '新建档案' : '按名称自动匹配' }],
      ),
  ),
  direct({
    name: 'order_import.preview',
    description: '生成导入预览：正式导入前要看完整预览时用，含匹配、新档案、数量金额、税费，不写业务表。',
    schema: z.strictObject(task),
  }),
  // 正式导入：一份或几份，一张卡片列全（order-card.ts）
  workflowTool(
    {
      name: 'order_import.execute',
      description:
        '正式导入已识别的订单：出确认卡片，卡片上列出客户和每个产品是新建还是用已有的、数量、单价、交期、合计，人确认后才建订单。不传参数是当前这份；一次导入几份传 workspaceIds（来自 order_import.list），一张卡片列全。',
      schema: z.strictObject({ ...task, workspaceIds: z.array(uuid).min(1).max(MAX_IMPORTS_PER_CARD).optional() }),
    },
    {
      card: (ctx, a) => importCard(orderDeps(ctx), orderCall(ctx, ctx.conversation.check()), a),
      confirmed: (ctx, stored) => executeImports(orderDeps(ctx), orderCall(ctx, ctx.conversation.check()), stored),
    },
  ),
  direct({
    name: 'order_import.retry',
    description: '重新识别失败的任务：识别没成要再识别一次时用（要花模型费用），保留附件和旧结果。',
    schema: z.strictObject(task),
  }),
  draftEdit(
    {
      name: 'order_import.undo',
      description: '撤回修改：要撤回最近一次识别结果修改时用，不撤销已导入的订单。',
      schema: z.strictObject(task),
    },
    (ctx, a) => draftEditCard(ctx, '撤回识别结果的上一次修改', a.taskId, () => [{ label: '改动', value: '撤回最近的一次修改' }]),
  ),
];
