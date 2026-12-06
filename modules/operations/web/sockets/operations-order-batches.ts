import type { OperationsApi, OrderBatchView } from '../../shared/index.js';

/** 已经订过货的那份订货单（重新导出时带着）：编号、单号、版本 */
type DraftBatch = NonNullable<OperationsApi['POST /order-batches/draft']['response']['batch']>;

/** 单据流转（登记到货、仓储页）、识别导入（到货单）、单据导出（订货单）读写订货单：只有请求和小函数，首屏的识别服务也引 */
export type OperationsOrderBatches = {
  /** 待到货的订货单 */
  readOrderBatches(): Promise<OperationsApi['GET /order-batches']['response']>;
  readOrderBatch(id: number): Promise<OperationsApi['GET /order-batches/:id']['response']>;
  /** 登记到货用：采购单所在的订货单，还没订过货的按这张采购单现排一份 */
  batchForPurchase(purchaseId: number): Promise<OperationsApi['POST /order-batches/for-purchase/:id']['response']>;
  /** 导出订货单前按几张采购单排一份（已订过货的带着原批次） */
  draftOrderBatch(purchaseIds: number[]): Promise<OperationsApi['POST /order-batches/draft']['response']>;
  /** 改到货安排（分几次到、各到多少），带读到时的版本号 */
  scheduleOrderBatch(
    batch: { id: number; version: number },
    schedule: OperationsApi['PUT /order-batches/:id/schedule']['body']['schedule'],
  ): Promise<OperationsApi['PUT /order-batches/:id/schedule']['response']>;
  /** 按订货单登记到货（服务端按下单先后分到各张采购单） */
  receiveOrderBatch(
    batch: { id: number },
    body: OperationsApi['POST /order-batches/:id/receive']['body'],
  ): Promise<OperationsApi['POST /order-batches/:id/receive']['response']>;
  /** 到货安排存进批次后，窗口里记着的批次换成服务端返回的新版本（没有返回时照旧） */
  batchAfterSave<Saved extends Pick<OrderBatchView, 'version'>>(batch: DraftBatch, saved: Saved | null): DraftBatch;
};
