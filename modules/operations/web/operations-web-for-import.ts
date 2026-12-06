// 交给识别导入前端的（插座 sockets/operations-web-for-import.ts），经 index.ts 对外：档案、订货单请求。首屏的识别服务也引：只引请求，不引界面件
import { operationsCatalog } from './catalog-api';
import { readOrderBatch, readOrderBatches, receiveOrderBatch } from './order-batch-api';
import type { OperationsWebForImport } from './sockets/operations-web-for-import';

export const operationsWebForImport: OperationsWebForImport = { catalog: operationsCatalog, readOrderBatches, readOrderBatch, receiveOrderBatch };
