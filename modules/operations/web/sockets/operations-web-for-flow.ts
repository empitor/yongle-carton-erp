import type { OperationsApi } from '../../shared/index.js';
import type { OperationsCatalog, PurchaseStatusTone } from './shared-catalog';
import type { ReadOrderBatch, ReadOrderBatches, ReceiveOrderBatch } from './shared-order-batches';

/**
 * 交给单据流转前端的：读供应商、采购单、库存品（选单据来源、按单号找采购单），仓储页和登记到货窗的订货单请求，
 * 采购单状态的颜色，按产品找成品。只有请求和小函数，不带窗口
 */
export type OperationsWebForFlow = {
  catalog: OperationsCatalog;
  /** 一张采购单，含已归档的 */
  readPurchase(id: number | string): Promise<OperationsApi['GET /purchases/:id']['response']>;
  /** 按单号找这家供应商的采购单（补登、换挂用）：服务端只回最近的 limit 张 */
  findPurchases(where: {
    supplierId: number;
    number: string;
    limit: number;
  }): Promise<OperationsApi['GET /purchases?withMetrics=1']['response']['rows']>;
  readOrderBatches: ReadOrderBatches;
  readOrderBatch: ReadOrderBatch;
  /** 登记到货用：采购单所在的订货单，还没订过货的按这张采购单现排一份 */
  batchForPurchase(purchaseId: number): Promise<OperationsApi['POST /order-batches/for-purchase/:id']['response']>;
  receiveOrderBatch: ReceiveOrderBatch;
  statusTone: PurchaseStatusTone;
  /** 库存品里原材料、成品混着时：只取成品，再按产品取 */
  finishedStockByProduct<T extends { kind?: string; productId?: number | null }>(items: readonly T[]): Map<number, T>;
};
