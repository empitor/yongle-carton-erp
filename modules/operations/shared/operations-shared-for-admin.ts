// 共用层的库存和采购小件（流水方向、条数上限、采购和库存的统计）：本模块的页面和服务端用（服务端交给数据管理的记录适配也用），
// 和服务端插座 operationsForAdmin 是两样东西。
import { inventoryMetrics, purchaseMetrics } from './business-metrics.js';
import { MAX_RECEIVE_ROWS } from './limits.js';
import { movementDirections, movementSchema } from './operations.js';

export const operationsSharedForAdmin = {
  inventoryMetrics,
  MAX_RECEIVE_ROWS,
  movementDirections,
  movementSchema,
  purchaseMetrics,
};
