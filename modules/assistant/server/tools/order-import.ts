// 只管：AI 导入（order_import.*）的工具定义和卡片。执行交给订单导入工作流（order-workflow.ts 和 order-import-*.ts）。
// 哪几条、什么情况出卡片由助手的名单定（chat/workflow-cards.ts、workflow-direct.ts）。
import { DRAFT_NOTE_MAX, DRAFT_VALUE_MAX, headerFields, lineFields, importForAssistant, recognitionModes } from '../../../import/shared/index.js';
import { inboxService, type WorkflowToolContext, workflowTool } from './context.js';
import { INBOX_TEXT_CHARS, fieldNames } from '../chat/workflow-args.js';
import { customerName, productName } from './card-targets.js';
import { z } from 'zod';
import { toolKit } from '../../../core/server/index.js';
const { positive, uuid } = toolKit;
type CardLine = toolKit.CardLine;
type WorkflowCard = toolKit.WorkflowCard;
/** 表头、明细的字段合在一起（重复的只留一个，先后照旧），给 z.enum 用 */
const [firstField, ...otherFields] = [...new Set([...headerFields, ...lineFields])];
/** 一次识别最多几份订单文件 */
export const MAX_ORDER_ATTACHMENTS = 6;
/**
 * 给模型看的修改写法：改表头、改明细合成一个对象（set-line 才带 lineId，field 按 op 用表头或明细的字段），
 * 省掉两份重复结构；每条再按 patchOperationSchema 校验，接受的写法和原来一样。
 */
const editOperation = z
  .strictObject({
    op: z.enum(['set-header', 'set-line']),
    lineId: uuid.optional(),
    field: z.enum([firstField, ...otherFields]),
    value: z.string().max(DRAFT_VALUE_MAX).nullable(),
    reason: z.string().max(DRAFT_NOTE_MAX),
  })
  .refine((v) => importForAssistant.patchOperationSchema.safeParse(v).success, '改表头不带 lineId、field 用表头字段；改明细要带 lineId、field 用明细字段');
const task = { taskId: uuid.optional() };
/** 识别成哪一类：客户订单或供应商到货单，省略是客户订单 */
const recognitionType = z.enum(recognitionModes).default('order');
/** order_import.from_inbox 的参数；执行时（order-import-intake.ts 的 fromInbox）按同一份结构取值 */
export const fromInboxArgs = z.strictObject({ inboxId: positive, expectedVersion: positive, recognitionType });
/** 一张导入卡片最多几份订单 */
const MAX_IMPORTS_PER_CARD = 6;

/** 交给订单导入工作流（order-workflow.ts 的 call）：直接执行拿校验过的参数，人点确认后拿卡片存下来的参数 */
const viaWorkflow = (name: string) => (ctx: WorkflowToolContext, args: unknown) => ctx.own.orderWorkflow.call(name, args, ctx.conversation);
/** 只交给工作流、不出卡片的几条 */
const direct = <S extends z.ZodType<Record<string, unknown>>>(info: { name: string; description: string; schema: S }) =>
  workflowTool(info, { run: viaWorkflow(info.name) });

/** 动的不是这次对话里交来的识别结果时那张卡片：写明是哪份文件、要改成什么（rowOf：识别结果里这一行是第几行） */
function draftEditCard(
  ctx: WorkflowToolContext,
  title: string,
  taskId: string | undefined,
  changes: (rowOf: (lineId: string | undefined) => number) => CardLine[],
): WorkflowCard {
  const wf = ctx.own.orderWorkflow;
  const w = wf.imports.get(wf.selected(ctx.conversation, taskId).task.workspaceId);
  const rowOf = (lineId: string | undefined) => (w.draft?.lines.findIndex((l) => l.id === lineId) ?? -1) + 1;
  return {
    label: title + '：' + w.fileName,
    summary: [{ label: '识别结果', value: w.fileName + '（不是这次对话里交来的）' }, ...changes(rowOf)],
    warnings: ['这份识别结果全员共用，改了别人也会看到。'],
  };
}
/** 改识别结果、匹配档案、撤回修改：直接执行和确认后都交给工作流；卡片只在动别的识别结果时出（chat/workflow-cards.ts 的 draftEdit） */
function draftEdit<S extends z.ZodType<Record<string, unknown>>>(
  info: { name: string; description: string; schema: S },
  card: (ctx: WorkflowToolContext, args: z.output<S>) => WorkflowCard,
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
        const item = inboxService(ctx.store, ctx.services.accounts).get(a.inboxId);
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
  // 正式导入：一份或几份，一张卡片列全（order-import-card.ts）
  workflowTool(
    {
      name: 'order_import.execute',
      description:
        '正式导入已识别的订单：出确认卡片，卡片上列出客户和每个产品是新建还是用已有的、数量、单价、交期、合计，人确认后才建订单。不传参数是当前这份；一次导入几份传 workspaceIds（来自 order_import.list），一张卡片列全。',
      schema: z.strictObject({ ...task, workspaceIds: z.array(uuid).min(1).max(MAX_IMPORTS_PER_CARD).optional() }),
    },
    {
      card: (ctx, a) => ctx.own.orderWorkflow.importCard(ctx.conversation, a),
      confirmed: (ctx, stored) => ctx.own.orderWorkflow.executeImports(ctx.conversation, stored),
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
