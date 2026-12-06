// 识别导入的表的删除、初始化规则，以及订单删掉前给导入记录打标记（modules/core/server/records/deletion-rules.ts）
import './deletion.js';
import '../schema/prompt-locations.js';
import './operation-labels.js';
import { arrivalTool } from './assistant/arrival-tool.js';
import type { ImportOwn } from './assistant/context.js';
import { orderImportTools } from './assistant/order-tools.js';
import { ownTask, taskView } from './assistant/order-tasks.js';
import { defaultWorkspaceDirectory } from '../schema/workspace.js';
import { ImportExecutionService } from './import-execution.js';
import { ImportManager } from './manager.js';
import { ReceiptAi } from './receipt-ai.js';
import { receiptSourceRouter } from './receipt-router.js';
import { withSourceParts } from './source-file.js';
import { importRouter } from './router.js';
import type { ImportForApp } from './sockets/import-for-app.js';
import type { WorkspaceOptions } from './workspace-store.js';
import type { ImportForAssistant } from './sockets/import-for-assistant.js';
export { prepareArrivalRecognition } from './arrival-recognition.js';
export { ImportManager } from './manager.js';

/**
 * 交给助手的（插座 sockets/import-for-assistant.ts）：订单导入的 11 条命令和到货识别，会话页的识别任务视图、
 * 卡片名单判断“是不是这次对话交来的”，这个进程里正在识别的任务，导入记录读法，原文件变成对话内容块
 */
export const importForAssistant: ImportForAssistant<ImportOwn> = {
  tools: [...orderImportTools, arrivalTool],
  orderTasks: () => ({ running: new Set<string>() }),
  ownTask,
  taskView,
  importRecords: (store) => ImportManager.importRecords(store),
  withSourceParts,
};

/** 交给装配的（插座 sockets/import-for-app.ts）：建总入口、正式导入、到货识别，AI 导入和送货单原件的地址，导入记录读法 */
export const importForApp: ImportForApp<{
  imports: ImportManager;
  execution: ImportExecutionService;
  receiptAi: ReceiptAi;
  ai: WorkspaceOptions['settings'];
  prompts: WorkspaceOptions['promptPresets'];
}> = {
  defaultDirectory: defaultWorkspaceDirectory,
  receiptAi: (store, ai, prompts) => new ReceiptAi(store, ai, prompts),
  open: (options) => new ImportManager(options),
  execution: (store, imports) => new ImportExecutionService(store, imports),
  router: importRouter,
  receiptRouter: receiptSourceRouter,
  importRecords: (store) => ImportManager.importRecords(store),
};
