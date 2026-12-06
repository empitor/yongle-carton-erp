// 单据导出的表的初始化规则（modules/core/server/records/deletion-rules.ts）
import './deletion.js';
import './operation-labels.js';
import './rehearsal-observation.js';
import { documentTools, recentExports } from './document-tools.js';
import type { DocumentsForAssistant } from './sockets/documents-for-assistant.js';
export { documentsRouter } from './router.js';
export { BusinessDocuments } from './service.js';
export { purgeExportFiles } from './export-records.js';
export { DocumentTemplateSettings } from './settings.js';
/** 给助手用的（插座 sockets/documents-for-assistant.ts）：单据导出的五条工具，写成中文的最近导出（jobs.status 用） */
export const documentsForAssistant: DocumentsForAssistant = { tools: documentTools, exports: recentExports };
export { checkDocumentFonts } from './measure.js';
// 排版自检（scripts/linux/verify-layout.mjs、verify-runtime.mjs）：拿虚构样张按几种纸张排版，不碰业务数据
export { layoutCases } from './layout-check.js';
export { renderBusinessForm } from './render.js';
export { sampleDocument } from './sample.js';
