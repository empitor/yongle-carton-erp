import type { OperationsCatalog } from './shared-catalog';
import type { ReadOrderBatch, ReadOrderBatches, ReceiveOrderBatch } from './shared-order-batches';

/** 交给识别导入前端的：到货单识别结果对供应商、采购单、库存品和订货单，按订货单登记到货。只有请求（首屏的识别服务也引） */
export type OperationsWebForImport = {
  catalog: OperationsCatalog;
  readOrderBatches: ReadOrderBatches;
  readOrderBatch: ReadOrderBatch;
  receiveOrderBatch: ReceiveOrderBatch;
};
