import type { z } from 'zod';
import type { ArchiveResult } from '../../core/shared/index.js';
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
 * 不在表里的几条照旧由 express 直接注册：上传（收原始字节）、下载原件（回文件）、错误档案下载（带下载头）。
 * 识别两条（订单、到货）在表里、服务端仍由 express 注册：正文带 stream 时边收边推进度（事件流），表里的 response 是最后 result
 * 事件的内容（不带 stream 时就是 JSON 回答），前端经 call({ aiToken, events }) 读。
 * 写入要带工作区自己的页面凭证（请求头 X-ERP-AI-Token，凭证在列表的 csrfToken 里）。
 */
type Revision = z.input<typeof workspaceRevisionSchema>;
type Workspace = ImportWorkspaceView;
/** 错误档案一页 */
type FailurePage = { items: ImportFailureRecord[]; total: number; offset: number; limit: number };

export type ImportsApi = {
  'GET /ai/imports': { response: ImportList };
  'GET /ai/imports/diagnostics': { query?: z.input<typeof diagnosticsQuerySchema>; response: FailurePage };
  'POST /ai/imports/batch': { body: z.input<typeof workspaceArchiveInputSchema>; response: ArchiveResult<string> };
  /** 永久删除的逐份结果和批量归档同一个样子 */
  'POST /ai/imports/delete-many': { body: z.input<typeof workspaceDeleteSchema>; response: ArchiveResult<string> };
  'GET /ai/imports/:id': { response: Workspace };
  'POST /ai/imports/:id/mode': { body: z.input<typeof workspaceModeSchema>; response: Workspace };
  'POST /ai/imports/:id/enqueue': { body: z.input<typeof workspaceEnqueueSchema>; response: Workspace };
  'POST /ai/imports/:id/analyze': { body: z.input<typeof workspaceAnalyzeSchema>; response: Workspace };
  'POST /ai/imports/:id/edit': { body: z.input<typeof workspaceEditSchema>; response: Workspace };
  'POST /ai/imports/:id/undo': { body: Revision; response: Workspace };
  'POST /ai/imports/:id/mapping': { body: z.input<typeof workspaceMappingSchema>; response: Workspace };
  'POST /ai/imports/:id/cancel': { body: Revision; response: Workspace };
  'GET /ai/imports/:id/matches': { response: ImportMatchData };
  'POST /ai/imports/:id/arrival/link': { body: z.input<typeof arrivalLinkSchema>; response: Workspace };
  'POST /ai/imports/:id/arrival/recognize': { body: z.input<typeof arrivalRecognizeSchema>; response: ArrivalSource };
  'GET /ai/imports/:id/standard-order': { response: StandardOrderCheck };
  'POST /ai/imports/:id/preview': {
    body: Pick<z.input<typeof importExecuteSchema>, 'expectedRevision' | 'batch'>;
    response: ImportPreview;
  };
  'POST /ai/imports/:id/execute': { body: z.input<typeof importExecuteSchema>; response: ImportReceipt };
  'GET /flow/sources/:sourceId': { response: ArrivalSource };
};
