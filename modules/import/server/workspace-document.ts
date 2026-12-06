/**
 * 工作区库（workspaces.sqlite）里存成 JSON 的两列的结构：一份识别工作区（workspaces.document）、
 * 一条识别失败记录（recognition_failures.document）。repository.ts 写入前按它认一遍，读出来用 parseStoredJson 按它校验。
 */
import { z } from 'zod';
import { aiProgressSchema } from '../../ai/shared/index.js';
import {
  mappingSchema,
  orderDraftSchema,
  recognitionModes,
  type DraftChange,
  type ImportFailureRecord,
  type ImportWorkspaceView,
  type OrderDraft,
} from '../shared/index.js';
import { importTaskStates } from '../shared/order-draft.js';

const importedSchema = z.object({
  orderId: z.number(),
  orderNumber: z.string(),
  executionId: z.string(),
  archived: z.boolean(),
  permanentlyDeleted: z.boolean().optional(),
  historical: z.boolean().optional(),
  sourceId: z.string().optional(),
});
const taskSchema = z.object({
  state: z.enum(importTaskStates),
  startedAt: z.string().optional(),
  error: z.string().optional(),
  failureId: z.string().optional(),
  diagnosticStorageError: z.string().optional(),
  progress: aiProgressSchema.optional(),
  position: z.number().optional(),
  limit: z.number().optional(),
  attempt: z.number().optional(),
});
const evaluationSchema = z.object({
  issues: z.array(z.object({ path: z.string(), message: z.string(), severity: z.enum(['error', 'review']) })),
  lineAmounts: z.record(z.string(), z.string().nullable()),
  totalQuantity: z.string().nullable(),
  totalAmount: z.string().nullable(),
});
const changeSchema = z.object({
  path: z.string(),
  label: z.string(),
  before: z.string().nullable(),
  after: z.string().nullable(),
  reason: z.string(),
  by: z.enum(['assistant', 'person']),
});

/**
 * 发给页面的一份工作区视图（view() 交出来的那份，类型 ImportWorkspaceView）的结构：页面按接口表的类型用，不再按结构认；
 * 库里存的那份在它上面扩展（下面的 workspaceObject）。和类型对不上 tsc 会报（satisfies）。
 * 任务、识别规则版本、到货关联上传时就写，库里必有；视图的类型里这几栏可省略，这里照类型写。
 */
export const importWorkspaceViewSchema = z.object({
  id: z.string(),
  revision: z.number().int().nonnegative(),
  fileName: z.string(),
  fileHash: z.string(),
  size: z.number(),
  createdAt: z.string(),
  parsed: z.object({ format: z.enum(['xls', 'xlsx', 'docx', 'doc', 'pdf', 'png', 'jpg']) }),
  draft: orderDraftSchema.nullable(),
  archived: z.boolean().optional(),
  mode: z.enum(recognitionModes),
  arrivalDocId: z.number().nullable().optional(),
  arrivalSourceId: z.string().nullable().optional(),
  evaluation: evaluationSchema.nullable(),
  changes: z.array(changeSchema),
  canUndo: z.boolean(),
  mapping: mappingSchema.optional(),
  mappingInvalidated: z.object({ customer: z.string().optional(), products: z.record(z.string(), z.string()) }).optional(),
  task: taskSchema.optional(),
  promptVersion: z.string().optional(),
  promptPreset: z.object({ id: z.string(), name: z.string(), revision: z.number(), hash: z.string() }).optional(),
  imported: importedSchema.optional(),
  historyImport: importedSchema.optional(),
}) satisfies z.ZodType<ImportWorkspaceView>;

/** 库里存的一份工作区：页面看到的那些，加上改动历史（撤销用）和操作记录；上传时就写的几栏一定有 */
export type Workspace = ImportWorkspaceView & {
  task: NonNullable<ImportWorkspaceView['task']>;
  arrivalDocId: number | null;
  arrivalSourceId: string | null;
  promptVersion: string;
  archived?: boolean;
  history: { draft: OrderDraft; changes: DraftChange[] }[];
  audits: { at: string; kind: string; revision: number; changes: DraftChange[] }[];
};

const view = importWorkspaceViewSchema.shape;
/**
 * 一份识别工作区：在页面视图的结构（上面的 importWorkspaceViewSchema）上扩展，加上改动历史（撤销用）和操作记录。
 * 和现在的写入代码写出来的样子一一对应：上传时就写的栏目（任务、到货关联、识别规则版本）库里一定有，
 * 视图里这几栏可省略，这里改成必有；会写 null 的写成可空；对不上的读到就报 StoredDataError，不默认、不丢。
 */
const workspaceObject = importWorkspaceViewSchema.extend({
  arrivalDocId: z.number().nullable(),
  arrivalSourceId: z.string().nullable(),
  task: view.task.unwrap(),
  promptVersion: z.string(),
  history: z.array(z.object({ draft: orderDraftSchema, changes: view.changes })),
  audits: z.array(z.object({ at: z.string(), kind: z.string(), revision: z.number(), changes: view.changes })),
});
export const storedWorkspace: z.ZodType<Workspace> = workspaceObject;
/**
 * 只读几栏时用的结构（重启补错误档案、列表摘要）：和整份同一套栏目，挑出要的几栏，
 * 一份工作区别处坏了不影响读这几栏。
 */
export const restartSubject = workspaceObject.pick({
  id: true,
  revision: true,
  fileName: true,
  fileHash: true,
  size: true,
  parsed: true,
  task: true,
});
export const workspaceSummary = workspaceObject.pick({
  fileName: true,
  fileHash: true,
  createdAt: true,
  task: true,
  mode: true,
  arrivalDocId: true,
  arrivalSourceId: true,
});

/**
 * 写进库之前按结构认一遍：对不上是程序自己拼错了（不是提交的内容、也不是模型交回的不对），
 * 记日志、按服务端错误报（回 500），不写进去。what 写明是哪张表哪一列哪一条。
 */
export function checkedForWrite<S extends z.ZodType>(schema: S, value: unknown, what: string) {
  const result = schema.safeParse(value);
  if (result.success) return;
  const rules = result.error.issues.map((i) => (i.path.length ? i.path.join('.') : '（整体）') + '：' + i.message);
  console.error('[识别导入] 要写进库的数据和结构对不上，没有写：' + what + '；' + rules.join('；'));
  throw new Error('要写进库的数据和结构对不上：' + what);
}
/** 写进库的 JSON 文字：先按结构认一遍（对不上见 checkedForWrite），认过的原样写 */
export function workspaceText(w: Workspace) {
  checkedForWrite(storedWorkspace, w, `workspaces.document（工作区 ${w.id}）`);
  return JSON.stringify(w);
}

/** 一条识别失败记录（不含密钥和原文） */
export const storedFailure: z.ZodType<ImportFailureRecord> = z.object({
  id: z.string(),
  recordedAt: z.string(),
  failedAt: z.string().nullable(),
  workspaceId: z.string().nullable(),
  fileName: z.string(),
  fileHash: z.string().nullable(),
  format: z.string().nullable(),
  size: z.number(),
  revision: z.number().nullable(),
  operation: z.enum(['analyze', 'chat', 'upload', 'restart']),
  stage: z.string(),
  stream: z.boolean().nullable(),
  durationMs: z.number().nullable(),
  operator: z.object({ id: z.string(), name: z.string() }).nullable(),
  provider: z.object({ endpoint: z.string().nullable(), model: z.string(), protocol: z.string().nullable() }),
  code: z.string(),
  httpStatus: z.number().nullable(),
  upstreamStatus: z.number().nullable(),
  message: z.string(),
  schemaIssues: z.array(z.object({ path: z.string(), code: z.string() })),
  response: z
    .object({
      event: z.string(),
      reason: z.string(),
      requestId: z.string().optional(),
      outputTokens: z.number().optional(),
      reasoningTokens: z.number().optional(),
      receivedChars: z.number().optional(),
    })
    .optional(),
  historical: z.boolean(),
});
