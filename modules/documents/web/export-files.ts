// 助手交付导出文件用的卡片和保存，合成插座值经 index.ts 对外
import { deliverBusinessFile, ExportFileCard } from './export-file';
import type { DocumentsWebForAssistant } from './sockets/documents-web-for-assistant';

export const documentsWebForAssistant: DocumentsWebForAssistant = { deliverBusinessFile, ExportFileCard };
