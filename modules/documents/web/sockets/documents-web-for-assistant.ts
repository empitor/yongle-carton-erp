/**
 * 插座 documentsWebForAssistant：助手交付导出文件用的文件卡片和保存（和人工导出同一条路：存好了才改单据状态），和认导出文件的结构。
 * 实现在 export-files.ts 标注这个类型；验收测试在 modules/documents/tests/sockets/documents-web-for-assistant.test.ts。
 */
import type { z } from 'zod';
import type { FileSaver, UiComponent } from '../../../core/web/index';
import type { DocumentExportStatus, DocumentsApi } from '../../shared/index';

/** 一份导出好的文件：下载地址、校验值、文件名、导出编号，交付后改不改状态 */
export type ExportedFile = Pick<DocumentExportStatus, 'url' | 'sha256' | 'filename' | 'exportId' | 'markOrdered' | 'markShipped'>;

export type DocumentsWebForAssistant = {
  /** 下载、核对校验值、用 save 保存好，再告诉服务端交付完成（这时才改业务状态）；没存成就不改 */
  deliverBusinessFile(
    file: Pick<ExportedFile, 'url' | 'sha256' | 'filename' | 'exportId'>,
    save: FileSaver,
  ): Promise<DocumentsApi['POST /documents/:id/complete']['response']>;
  /** 一份导出文件的卡片：文件名、存好后单据怎么变、保存按钮 */
  ExportFileCard: UiComponent<{ file: ExportedFile }>;
  /** 认一份导出好的文件（回复事件流的下载、消息里的导出文件、导出卡片执行结果里的 file）：别的键原样留着 */
  exportedFile: z.ZodType<ExportedFile>;
};
