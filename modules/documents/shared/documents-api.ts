import type { z } from 'zod';
import type { ApiFile } from '../../core/shared/index.js';
import type {
  batchPreviewSchema,
  documentExportSchema,
  documentPreviewQuerySchema,
  exportCompleteSchema,
  previewFileSchema,
  templatePreviewSchema,
  templateSampleSchema,
} from './business-export.js';
import type { BusinessForm } from './business-form.js';
import type { DocumentTemplateState, templateSettingsSchema } from './document-templates.js';
import type { DocumentExportStatus } from './export-record.js';

/*
 * 单据导出的接口表（服务端 modules/documents/server/router.ts，挂在 /api/documents 下）。表的写法见 modules/core/shared/api-table.ts。
 * 回文件内容的三个（预览 Word 排版、测试样张、导出文件）回 ApiFile。
 */
export type DocumentsApi = {
  'GET /documents/preview/:kind/:id': { query?: z.input<typeof documentPreviewQuerySchema>; response: BusinessForm };
  'POST /documents/preview-batch': { body: z.input<typeof batchPreviewSchema>; response: BusinessForm };
  /** 预览 Word 排版：只排版给人看，不占订货单号、不写导出记录 */
  'POST /documents/preview-file': { body: z.input<typeof previewFileSchema>; response: ApiFile };
  'GET /documents/templates': { response: DocumentTemplateState };
  'POST /documents/templates': { body: z.input<typeof templateSettingsSchema>; response: DocumentTemplateState };
  'POST /documents/templates/preview': { body: z.input<typeof templatePreviewSchema>; response: BusinessForm };
  /** 测试样张文件（Word 或 Excel，下载） */
  'POST /documents/templates/sample': { body: z.input<typeof templateSampleSchema>; response: ApiFile };
  'POST /documents': { body: z.input<typeof documentExportSchema>; response: DocumentExportStatus };
  'GET /documents/:id': { response: DocumentExportStatus };
  /** 正式导出的文件（下载；回完了记已下载） */
  'GET /documents/:id/file': { response: ApiFile };
  'POST /documents/:id/complete': { body: z.input<typeof exportCompleteSchema>; response: DocumentExportStatus };
};
