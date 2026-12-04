import type { ApiJson } from '../../core/shared/index.js';
import type { OperationsApi, OrderBatchView, PurchaseRowView, PurchaseView, StockItemBaseView } from '../shared/index.js';
import { AppError, type Actor, type Store } from '../../core/server/index.js';

/** 用于推算批次的已确认或已撤销完工单。没有可读的生产任务时，task 为空。 */
export type ProductionFact = {
  id: number;
  number: string;
  version: number;
  reversed: boolean;
  taskId: number | null;
  task: { number: string; orderIds: readonly number[] } | null;
  correctionOf: number | null;
  materials: readonly { stockId: number; issued: string; returned: string }[];
  operator: string;
  notes: string;
};

export type ReceiveResult = OperationsApi<ApiJson>['POST /order-batches/:id/receive']['response'];

export type FlowOperationsHooks = {
  purchaseArrivals(store: Store, purchaseIds: number[]): {
    receivedUnits: ReadonlyMap<number, number>;
    apply(purchases: PurchaseRowView[]): PurchaseView[];
  };
  reservedUnits(store: Store, ids?: readonly number[]): ReadonlyMap<number, number>;
  purchaseReferenced(store: Store, purchaseId: number): boolean;
  referencedStock(store: Store, ids: readonly number[]): ReadonlySet<number>;
  batchArrivals(store: Store, batchId: number): OrderBatchView['arrivals'];
  batchHasArrivals(store: Store, batchId: number): boolean;
  documentNumbers(store: Store, ids: number[]): ReadonlyMap<string, { kind: string; number: string }>;
  /** 批量读完工单及生产任务，按完工单编号的文字形式索引。 */
  productionFacts(store: Store, ids: readonly number[]): ReadonlyMap<string, ProductionFact>;
  detachPurchaseLines(store: Store, lineIds: number[], actor: Actor): void;
  alignStock(store: Store, before: StockItemBaseView, after: StockItemBaseView, actor: Actor): void;
  registerArrival(store: Store, target: { batchId: number } | { purchaseId: number }, raw: unknown, who: Actor | null | undefined): ReceiveResult;
};

let flowHooks: FlowOperationsHooks | undefined;

type BatchExportHooks = {
  link(store: Store, batchId: number, exportId: string): void;
  remove(store: Store, batchId: number): void;
};
let batchExportHooks: BatchExportHooks | undefined;

export const operationsRegistry = {
  registerFlow(hooks: FlowOperationsHooks): void {
    if (flowHooks) throw new AppError('单据流转模块已登记采购库存钩子。', 500);
    flowHooks = hooks;
  },
};

export function registerBatchExports(hooks: BatchExportHooks): void {
  if (batchExportHooks) throw new AppError('单据导出模块已登记订货批次的来源导出。', 500);
  batchExportHooks = hooks;
}

export function requireBatchExportHooks(): BatchExportHooks {
  if (!batchExportHooks) throw new AppError('缺少单据导出模块的订货批次来源登记。', 500);
  return batchExportHooks;
}

export function requireFlowHooks(): FlowOperationsHooks {
  if (!flowHooks) throw new AppError('缺少单据流转模块的采购库存钩子登记。', 500);
  return flowHooks;
}
