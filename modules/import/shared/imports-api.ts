import type { z } from 'zod';
import type { AiProgress } from '../../ai/shared/index.js';
import type { ApiFile, ArchiveResult } from '../../core/shared/index.js';
import type { ArrivalSource } from './arrival-source.js';
import type { ImportFailureRecord } from './failure-record.js';
import type { ImportPreview, ImportReceipt, StandardOrderCheck } from './import-plan.js';
import type { ImportMatchData } from './import-matching.js';
import type { ImportWorkspaceView } from './order-draft.js';
import type { ImportList } from './workspace-list.js';
import type {
  arrivalLinkSchema,
  arrivalRecognizeSchema,
  diagnosticsQuerySchema,
  importExecuteSchema,
  RecognitionMode,
  workspaceAnalyzeSchema,
  workspaceArchiveInputSchema,
  workspaceDeleteSchema,
  workspaceEditSchema,
  workspaceEnqueueSchema,
  workspaceMappingSchema,
  workspaceModeSchema,
  workspaceRevisionSchema,
} from './workspace-inputs.js';

/*
 * AI 导入工作区的接口表（服务端 modules/import/server/router.ts、arrival-router.ts、workspace-admin-router.ts，挂在 /api/ai/imports 下；
 * 到货原件的识别记录 receipt-router.ts 挂在 /api/flow 下）。表的写法见 modules/core/shared/api-table.ts。
 * 上传收原始字节（文件名放请求头 X-File-Name，按 encodeURIComponent 编码；X-Import-Mode 说新文件按哪种类型识别），
 * 原件和错误档案回文件（错误档案带 ?download=1 时加下载头）。
 * 识别两条（订单、到货）正文带 stream 时边收边推进度（事件流），表里的 response 是最后 result 事件的内容
 * （不带 stream 时就是 JSON 回答），前端经 call({ aiToken, events }) 读。
 * 写入要带工作区自己的页面凭证（请求头 X-ERP-AI-Token，凭证在列表的 csrfToken 里）。
 */
type Revision = z.input<typeof workspaceRevisionSchema>;
type Workspace = ImportWorkspaceView;
/** 错误档案一页 */
type FailurePage = { items: ImportFailureRecord[]; total: number; offset: number; limit: number };
/**
 * 识别推的事件：进度，失败时最后一条 error（服务端 server/ai-stream.ts 的 replyAi 推）。订单识别的 error 带出错类别 code，
 * 到货识别的带错误档案编号 failureId（server/router.ts、server/arrival-router.ts 的 failure）
 */
type Recognizing<Failure> = { progress: AiProgress; error: { message: string } & Failure };

export type ImportsApi = {
  'GET /ai/imports': { response: ImportList };
  'GET /ai/imports/diagnostics': { query?: z.input<typeof diagnosticsQuerySchema>; response: FailurePage };
  /** 一条错误档案（JSON 文件） */
  'GET /ai/imports/diagnostics/:failureId': { query?: { download?: '1' }; response: ApiFile };
  /** 撞上还没处理的同一份文件时回那一份、带 duplicate */
  'POST /ai/imports/upload': {
    headers: { 'X-File-Name': string; 'X-Import-Mode': RecognitionMode };
    body: ApiFile;
    response: { workspace: Workspace; duplicate?: boolean };
  };
  'POST /ai/imports/batch': { body: z.input<typeof workspaceArchiveInputSchema>; response: ArchiveResult<string> };
  /** 永久删除的逐份结果和批量归档同一个样子 */
  'POST /ai/imports/delete-many': { body: z.input<typeof workspaceDeleteSchema>; response: ArchiveResult<string> };
  'GET /ai/imports/:id': { response: Workspace };
  /** 原件：图片带 ?view=image 直接显示，别的下载 */
  'GET /ai/imports/:id/file': { query?: { view?: 'image' }; response: ApiFile };
  'POST /ai/imports/:id/mode': { body: z.input<typeof workspaceModeSchema>; response: Workspace };
  'POST /ai/imports/:id/enqueue': { body: z.input<typeof workspaceEnqueueSchema>; response: Workspace };
  'POST /ai/imports/:id/analyze': { body: z.input<typeof workspaceAnalyzeSchema>; events: Recognizing<{ code: string }>; response: Workspace };
  'POST /ai/imports/:id/edit': { body: z.input<typeof workspaceEditSchema>; response: Workspace };
  'POST /ai/imports/:id/undo': { body: Revision; response: Workspace };
  'POST /ai/imports/:id/mapping': { body: z.input<typeof workspaceMappingSchema>; response: Workspace };
  'POST /ai/imports/:id/cancel': { body: Revision; response: Workspace };
  'GET /ai/imports/:id/matches': { response: ImportMatchData };
  'POST /ai/imports/:id/arrival/link': { body: z.input<typeof arrivalLinkSchema>; response: Workspace };
  'POST /ai/imports/:id/arrival/recognize': {
    body: z.input<typeof arrivalRecognizeSchema>;
    events: Recognizing<{ failureId: string }>;
    response: ArrivalSource;
  };
  'GET /ai/imports/:id/standard-order': { response: StandardOrderCheck };
  'POST /ai/imports/:id/preview': {
    body: Pick<z.input<typeof importExecuteSchema>, 'expectedRevision' | 'batch'>;
    response: ImportPreview;
  };
  'POST /ai/imports/:id/execute': { body: z.input<typeof importExecuteSchema>; response: ImportReceipt };
  'GET /flow/sources/:sourceId': { response: ArrivalSource };
};
