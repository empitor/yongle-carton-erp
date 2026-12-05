// 给别的模块用的订货单读写、成品库存和状态色，合成一个对象经 index.ts 对外；只放轻的请求和小函数，
// 首屏的识别服务也引它（首屏的搜索面板只用档案读取 operationsCatalog，单独转出）
import type { RowDrafts } from './BatchSchedule';
import {
  batchAfterSave,
  batchForPurchase,
  draftOrderBatch,
  readOrderBatch,
  readOrderBatches,
  receiveOrderBatch,
  scheduleOrderBatch,
  type OrderBatch,
  type OrderBatchDraft,
} from './order-batch-api';
import { findPurchases } from './list-api';
import { readPurchase } from './record-api';
import { operationsStatusTone } from './status-tone';
import { finishedStockByProduct } from './stock-lookup';

export const operationsApi = {
  batchForPurchase,
  draftOrderBatch,
  readOrderBatch,
  readOrderBatches,
  receiveOrderBatch,
  scheduleOrderBatch,
  batchAfterSave,
  finishedStockByProduct,
  findPurchases,
  readPurchase,
  statusTone: operationsStatusTone,
};

export interface OperationsTypes {
  OrderBatch: OrderBatch;
  OrderBatchDraft: OrderBatchDraft;
  RowDrafts: RowDrafts;
}
