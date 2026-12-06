// 单据导出的表的初始化规则（modules/core/server/records/deletion-rules.ts）
import './deletion.js';
import './operation-labels.js';
import './rehearsal-observation.js';
import { documentTools, recentExports } from './document-tools.js';
import { purgeExportFiles } from './export-records.js';
import { checkDocumentFonts } from './measure.js';
import { documentsRouter } from './router.js';
import type { DocumentsForApp } from './sockets/documents-for-app.js';
import type { DocumentsForAssistant } from './sockets/documents-for-assistant.js';
/** 给助手用的（插座 sockets/documents-for-assistant.ts）：单据导出的五条工具，写成中文的最近导出（jobs.status 用） */
export const documentsForAssistant: DocumentsForAssistant = { tools: documentTools, exports: recentExports };
/** 交给装配的（插座 sockets/documents-for-app.ts）：导出的地址、启动前查字体、每日清理过期的导出文件内容 */
export const documentsForApp: DocumentsForApp = {
  router: documentsRouter,
  checkFonts: checkDocumentFonts,
  purgeExportFiles: (store) => purgeExportFiles(store),
};
export { checkDocumentFonts } from './measure.js';
// 排版自检（scripts/linux/verify-layout.mjs、verify-runtime.mjs）：拿虚构样张按几种纸张排版，不碰业务数据
export { layoutCases } from './layout-check.js';
export { renderBusinessForm } from './render.js';
export { sampleDocument } from './sample.js';
