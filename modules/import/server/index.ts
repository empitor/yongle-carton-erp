// 识别导入的表的删除、初始化规则，以及订单删掉前给导入记录打标记（modules/core/server/records/deletion-rules.ts）
import './deletion.js';
import '../schema/prompt-locations.js';
import './operation-labels.js';
import { arrivalTool } from './assistant/arrival-tool.js';
import type { ImportOwn } from './assistant/context.js';
import { orderImportTools } from './assistant/order-tools.js';
import { ownTask, taskView } from './assistant/order-tasks.js';
import type { ImportForAssistant } from './sockets/import-for-assistant.js';
export { prepareArrivalRecognition } from './arrival-recognition.js';
export { ImportExecutionService } from './import-execution.js';
export { ImportManager } from './manager.js';
export { ReceiptAi } from './receipt-ai.js';
export { receiptSourceRouter } from './receipt-router.js';
export { defaultWorkspaceDirectory } from '../schema/workspace.js';
export { importRouter } from './router.js';
export { withSourceParts } from './source-file.js';

/**
 * 交给助手的（插座 sockets/import-for-assistant.ts）：订单导入的 11 条命令和到货识别，会话页的识别任务视图、
 * 卡片名单判断“是不是这次对话交来的”，和这个进程里正在识别的任务
 */
export const importForAssistant: ImportForAssistant<ImportOwn> = {
  tools: [...orderImportTools, arrivalTool],
  orderTasks: () => ({ running: new Set<string>() }),
  ownTask,
  taskView,
};
