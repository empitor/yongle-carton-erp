import type { OperationsApi, OrderBatchView } from '../shared/index.js';
import { call } from '../../core/web/index';
import type { OperationsOrderBatches } from './sockets/operations-order-batches';

/**
 * 订货单（一次向供应商订货的批次）的请求：仓库页、采购单详情、导出订货单、登记到货和 AI 导入的到货单都走这里。
 * 地址见采购库存接口表（modules/operations/shared/operations-api.ts）。
 */

const stock = call<OperationsApi>();

/** 改到货安排交上去的那几段 */
type ScheduleInput = OperationsApi['PUT /order-batches/:id/schedule']['body']['schedule'];
/** 登记到货：每行实到、不合格、实际入库，和请求号、到货日期这些 */
type ReceiveBody = OperationsApi['POST /order-batches/:id/receive']['body'];

/** 待到货的订货单 */
export const readOrderBatches = () => stock('GET /order-batches');
export const readOrderBatch = (id: number) => stock('GET /order-batches/:id', { params: { id } });
/** 采购单所在的订货单（没有时服务端回 null） */
export const batchOfPurchase = (purchaseId: number) =>
  stock('GET /order-batches/by-purchase/:id', { params: { id: purchaseId } });
/** 登记到货用：采购单所在的订货单，还没订过货的按这张采购单现排一份 */
export const batchForPurchase = (purchaseId: number) =>
  stock('POST /order-batches/for-purchase/:id', { params: { id: purchaseId }, body: {} });
/** 导出订货单前按几张采购单排一份（已订过货的带着原批次） */
export const draftOrderBatch = (purchaseIds: number[]) => stock('POST /order-batches/draft', { body: { purchaseIds } });
export type OrderBatchDraft = Awaited<ReturnType<typeof draftOrderBatch>>;

/** 改到货安排（分几次到、各到多少） */
export const scheduleOrderBatch = (batch: { id: number; version: number }, schedule: ScheduleInput) =>
  stock('PUT /order-batches/:id/schedule', { params: { id: batch.id }, body: { expectedVersion: batch.version, schedule } });

/** 按订货单登记到货（服务端按下单先后分到各张采购单） */
export const receiveOrderBatch = (batch: { id: number }, body: ReceiveBody) =>
  stock('POST /order-batches/:id/receive', { params: { id: batch.id }, body });


/** 已经订过货的那份订货单（重新导出时带着）：编号、单号、版本 */
type DraftBatch = NonNullable<OrderBatchDraft['batch']>;

/**
 * 到货安排存进批次后，窗口里记着的批次换成服务端返回的新版本（没有返回时照旧）。
 * 返回的是改完的整份订货单，这里只看版本号。
 */
export function batchAfterSave<Saved extends Pick<OrderBatchView, 'version'>>(
  batch: DraftBatch,
  saved: Saved | null,
): DraftBatch {
  return { ...batch, version: saved && Number.isInteger(saved.version) ? saved.version : batch.version };
}

/** 订货单的请求合成插座值经 index.ts 对外：单据流转、识别导入、单据导出用 */
export const operationsOrderBatches: OperationsOrderBatches = {
  readOrderBatches,
  readOrderBatch,
  batchForPurchase,
  draftOrderBatch,
  scheduleOrderBatch,
  receiveOrderBatch,
  batchAfterSave,
};
