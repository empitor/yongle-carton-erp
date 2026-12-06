// 交给单据流转前端的（插座 sockets/operations-web-for-flow.ts），经 index.ts 对外：档案、采购单、订货单请求，状态颜色，按产品找成品。只引请求和小函数，不引界面件
import { operationsCatalog } from './catalog-api';
import { findPurchases } from './list-api';
import { batchForPurchase, readOrderBatch, readOrderBatches, receiveOrderBatch } from './order-batch-api';
import { readPurchase } from './record-api';
import type { OperationsWebForFlow } from './sockets/operations-web-for-flow';
import { operationsStatusTone } from './status-tone';
import { finishedStockByProduct } from './stock-lookup';

export const operationsWebForFlow: OperationsWebForFlow = {
  catalog: operationsCatalog,
  readPurchase,
  findPurchases,
  readOrderBatches,
  readOrderBatch,
  batchForPurchase,
  receiveOrderBatch,
  statusTone: operationsStatusTone,
  finishedStockByProduct,
};
