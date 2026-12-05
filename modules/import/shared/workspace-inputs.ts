import { z } from 'zod';
import { archiveInputSchema, previewDigestSchema } from '../../core/shared/index.js';
import { mappingSchema } from './import-mapping.js';
import { patchOperationSchema, type ParsedFile } from './order-draft.js';

/*
 * 识别工作区接口收的正文和查询参数（服务端 modules/import/server 按它们校验，接口表 imports-api.ts 照它们的输入写类型）。
 * 改识别结果、换类型都带打开时的版本号，别人先改过就拒绝。
 */

/** 识别类型：客户订单、供应商到货单 */
export const recognitionModes = ['order', 'arrival'] as const;
export type RecognitionMode = (typeof recognitionModes)[number];
/** 工作区编号是 UUID，版本号从 0 起 */
export const workspaceId = z.uuid();
export const WORKSPACE_FIRST_VERSION = 0;
/** 识别原件最多多少兆：服务端收文件、页面上传前都按它 */
export const ORIGINAL_MAX_MB = 10;
/** 识别原件收哪些扩展名、各是什么格式：服务端认格式、页面选文件框只列这些都按它 */
export const originalFormats = {
  '.xlsx': 'xlsx',
  '.docx': 'docx',
  '.xls': 'xls',
  '.doc': 'doc',
  '.pdf': 'pdf',
  '.png': 'png',
  '.jpg': 'jpg',
  '.jpeg': 'jpg',
} as const satisfies Record<string, ParsedFile['format']>;
/** 一次最多改几处识别结果（页面和助手同一个上限）、最多永久删除几份 */
export const MAX_DRAFT_OPERATIONS = 100;
const MAX_DELETE = 200;
/** 按批导入时一批最多几份 */
const MAX_BATCH = 200;
/** 正式导入时页面上勾了“是另一个产品”的行最多几行、每个行编号多长 */
const DISTINCT_MAX = 500;
const LINE_ID_MAX = 100;
/** 错误档案一页几条（服务端按它分页，页面按它翻）、翻页的偏移上限 */
export const FAILURE_PAGE = 50;
const MAX_OFFSET = 1_000_000;

export const workspaceRevisionSchema = z.strictObject({ expectedRevision: z.number().int().nonnegative() });
export const workspaceModeSchema = workspaceRevisionSchema.extend({ mode: z.enum(recognitionModes) });
export const workspaceEnqueueSchema = workspaceRevisionSchema.extend({ stream: z.boolean().default(true) });
/** 当场识别订单：stream 为真时边识别边推进度，force 为真时覆盖已有结果 */
export const workspaceAnalyzeSchema = workspaceEnqueueSchema.extend({ force: z.boolean().default(false) });
export const workspaceEditSchema = workspaceRevisionSchema.extend({
  operations: z.array(patchOperationSchema).min(1).max(MAX_DRAFT_OPERATIONS),
});
export const workspaceMappingSchema = workspaceRevisionSchema.extend({ mapping: mappingSchema });
/** 把识别结果关联到登记好的到货单（docId 为 null 是解除），可以顺带记下到货原件 */
export const arrivalLinkSchema = workspaceRevisionSchema.extend({
  docId: z.number().int().positive().nullable(),
  sourceId: z.uuid().nullable().optional(),
});
/** 识别到货单：stream 为真时边识别边推进度，force 为真时覆盖已有结果 */
export const arrivalRecognizeSchema = z.object({ stream: z.boolean().default(true), force: z.boolean().default(false) });
/**
 * 导入预览带的：识别结果的版本号；按批导入（批量导入窗按顺序一份份导）时，这一批里前面已经导入了的几份工作区（batch），
 * 它们刚建的、和这一份某行资料完全一样的产品直接用。预览的正文就是这两项（服务端从 importExecuteSchema 里挑出来认）。
 */
const importBatchSchema = workspaceRevisionSchema.extend({ batch: z.array(workspaceId).max(MAX_BATCH).default([]) });
/** 按导入预览正式导入：带回预览时识别结果的版本号、同一批和预览摘要，确认看过了 */
export const importExecuteSchema = importBatchSchema.extend({
  previewDigest: previewDigestSchema,
  acknowledged: z.literal(true),
  // 页面上勾了“是另一个产品”的行（已有同名、尺寸或材质不同的新产品）
  distinctProducts: z.array(z.string().max(LINE_ID_MAX)).max(DISTINCT_MAX).default([]),
});
/** 归档、恢复识别文件（和档案、单据的批量归档同一个写法） */
export const workspaceArchiveInputSchema = archiveInputSchema(workspaceId, WORKSPACE_FIRST_VERSION);
/** 批量永久删除 */
export const workspaceDeleteSchema = z.object({
  items: z.array(z.object({ id: workspaceId, version: z.number().int() })).min(1).max(MAX_DELETE),
});
/** 错误档案列表：只看一份工作区的，按偏移翻页 */
export const diagnosticsQuerySchema = z.object({
  workspaceId: workspaceId.optional(),
  offset: z.coerce.number<number | string>().int().min(0).max(MAX_OFFSET).default(0),
});
