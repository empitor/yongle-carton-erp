// 共用层的库存和采购小件（流水方向、条数上限、采购和库存的统计、状态动作）：模块外只有数据管理用（给助手的 records.* 查记录、改记录），
// 本模块的页面和服务端也用；和服务端插座 operationsForAdmin 是两样东西。
import { inventoryMetrics, purchaseMetrics } from './business-metrics.js';
import { MAX_RECEIVE_ROWS } from './limits.js';
import { movementDirections, movementSchema } from './operations.js';
import { statusActionFor } from './record-status.js';

export const operationsSharedForAdmin = {
  inventoryMetrics,
  MAX_RECEIVE_ROWS,
  movementDirections,
  movementSchema,
  purchaseMetrics,
  statusActionFor,
};
