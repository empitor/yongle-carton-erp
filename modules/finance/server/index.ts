// 初始化时财务清空自己的表
import './reset.js';
import { readFinanceTool } from './assistant.js';
import { inventoryBookCheck } from './costing/costing-book-check.js';
import { sourceScanCheck, unreadableSources } from './events/source-scan-check.js';

/** 给助手用的：读财务的工具（finance.*），系统体检里库存和账面价值的对比、补扫对照的自检 */
export const financeForAssistant = {
  readTool: readFinanceTool, inventoryBook: inventoryBookCheck, sourceScan: sourceScanCheck, unreadableSources,
};
export { financeRouter } from './router.js';
