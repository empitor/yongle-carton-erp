// 共用层的库存和采购小件（流水方向、条数上限、采购和库存的统计、状态动作），助手查记录和本模块页面都用，和服务端插座 operationsForAssistant 是两样东西。
import { inventoryMetrics, purchaseMetrics } from './business-metrics.js';
import { MAX_RECEIVE_ROWS } from './limits.js';
import { movementDirections, movementSchema } from './operations.js';
import { statusActionFor } from './record-status.js';

export const operationsSharedForAssistant = {
  inventoryMetrics,
  MAX_RECEIVE_ROWS,
  movementDirections,
  movementSchema,
  purchaseMetrics,
  statusActionFor,
};
