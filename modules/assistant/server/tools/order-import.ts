// 只管：AI 导入（order_import.*）的工具定义。执行在 order-workflow.ts 和 order-import-*.ts。
import { DRAFT_NOTE_MAX, DRAFT_VALUE_MAX, headerFields, lineFields, importForAssistant, recognitionModes } from '../../../import/shared/index.js';
import { positive, uuid } from './context.js';
import { toolSpec } from './define.js';
import { z } from 'zod';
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
// 出确认卡片的几条单独导出：卡片按 argsOf 取校验过的参数（chat/workflow-cards.ts）
export const orderImportFromInbox = toolSpec({
  name: 'order_import.from_inbox',
  description:
    '转进 AI 导入：要把收件箱里的文件交给 AI 导入时用（不识别、不收费）。订单关联到当前任务，要识别接着用 order_import.start；到货单返回 workspaceId，接着用 arrival.recognize；唛头不转，用 marks.add 挂到产品。',
  risk: 'workflow',
  schema: fromInboxArgs,
});
export const orderImportEdit = toolSpec({
  name: 'order_import.edit',
  description: '改识别结果：operations 写 set-header 或 set-line，lineId 来自 order_import.get；不知道的不猜。',
  risk: 'workflow',
  schema: z.strictObject({
    ...task,
    expectedRevision: z.number().int(),
    operations: z.array(editOperation).min(1).max(100),
  }),
});
export const orderImportMatch = toolSpec({
  name: 'order_import.match',
  description:
    '匹配档案：要给识别结果配客户和产品时用。不传参数按名称和历史订单自动匹配，模糊的返回差异让人核对；也可指定 customerId，或 line（从 1 起）配 productId/productCode。不凭相似型号猜。',
  risk: 'workflow',
  schema: z.strictObject({
    ...task,
    customerId: positive.optional(),
    line: positive.optional(),
    productId: positive.optional(),
    productCode: z.string().min(1).max(100).optional(),
    createNew: z.boolean().optional(),
  }),
});
export const orderImportExecute = toolSpec({
  name: 'order_import.execute',
  description:
    '正式导入已识别的订单：出确认卡片，卡片上列出客户和每个产品是新建还是用已有的、数量、单价、交期、合计，人确认后才建订单。不传参数是当前这份；一次导入几份传 workspaceIds（来自 order_import.list），一张卡片列全。',
  risk: 'workflow',
  schema: z.strictObject({ ...task, workspaceIds: z.array(uuid).min(1).max(MAX_IMPORTS_PER_CARD).optional() }),
});
export const orderImportUndo = toolSpec({
  name: 'order_import.undo',
  description: '撤回修改：要撤回最近一次识别结果修改时用，不撤销已导入的订单。',
  risk: 'workflow',
  schema: z.strictObject(task),
});
/** 按流程先后排（命令目录组内照这个顺序列） */
export const orderImportTools = [
  toolSpec({
    name: 'order_import.list',
    description: '列出识别工作区：要看订单导入页里有哪些工作区（含手工上传的）时用，不识别。',
    risk: 'workflow',
    schema: z.strictObject({}),
  }),
  orderImportFromInbox,
  toolSpec({
    name: 'order_import.attach',
    description:
      '关联工作区：要把已有的销售订单工作区接进当前任务时用（不复制、不识别、不收费），返回最新识别结果和匹配候选。',
    risk: 'workflow',
    schema: z.strictObject({ workspaceId: uuid }),
  }),
  toolSpec({
    name: 'order_import.start',
    description:
      '识别订单文件：识别会话附件或已在本会话的文件任务（识别要花模型费用）。附件传 attachmentIds，已在本会话的文件任务传 taskIds，都不传时先用当前消息的附件、没有就用当前任务；多份一次传全，不要逐份调；相同文件复用原任务，不重复收费。',
    risk: 'workflow',
    schema: z.strictObject({
      attachmentIds: z.array(uuid).max(MAX_ORDER_ATTACHMENTS).optional(),
      taskIds: z.array(uuid).max(MAX_ORDER_ATTACHMENTS).optional(),
      recognitionType,
    }),
  }),
  toolSpec({
    name: 'order_import.get',
    description: '读识别结果：要看关联工作区的最新识别结果、金额、匹配候选、预览和错误时用。',
    risk: 'workflow',
    schema: z.strictObject(task),
  }),
  toolSpec({
    name: 'order_import.select',
    description: '切换文件任务：要在本会话已有的文件任务之间换一份时用，不重新识别；有多个时先问用户是哪份。',
    risk: 'workflow',
    schema: z.strictObject({ taskId: uuid }),
  }),
  orderImportEdit,
  orderImportMatch,
  toolSpec({
    name: 'order_import.preview',
    description: '生成导入预览：正式导入前要看完整预览时用，含匹配、新档案、数量金额、税费，不写业务表。',
    risk: 'workflow',
    schema: z.strictObject(task),
  }),
  orderImportExecute,
  toolSpec({
    name: 'order_import.retry',
    description: '重新识别失败的任务：识别没成要再识别一次时用（要花模型费用），保留附件和旧结果。',
    risk: 'workflow',
    schema: z.strictObject(task),
  }),
  orderImportUndo,
];
