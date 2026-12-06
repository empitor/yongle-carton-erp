/**
 * 插座 operationsRegistry：采购库存留给单据流转的登记口子。单据流转启动时登记一次单据事实和连带（FlowOperationsHooks），
 * 采购库存的完整视图、保存和登记到货按它取到货、占用、引用、完工单这些单据流转的事实；登记第二次报错。
 * 实现（server/registry.ts）标注这个类型；验收测试在 modules/operations/tests/sockets/。
 */
import type { Actor, Store } from '../../../core/server/index.js';
import type { ApiJson } from '../../../core/shared/index.js';
import type { OperationsApi, OrderBatchView, PurchaseRowView, PurchaseView } from '../../shared/index.js';
import type { StockItemBaseView } from '../../shared/operations-views.js';

/** 推算成品批次用的已生效或已撤销完工单；没有可读的生产任务时 task 是 null */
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

/** 按订货单登记到货的回答（和接口 POST /order-batches/:id/receive 同一个） */
export type ReceiveResult = OperationsApi<ApiJson>['POST /order-batches/:id/receive']['response'];

/** 单据流转登记的事实和连带 */
export type FlowOperationsHooks = {
  /** 这几张采购单各明细的已到货（按有效到货现算），和把到货补进采购单视图 */
  purchaseArrivals(store: Store, purchaseIds: number[]): {
    receivedUnits: ReadonlyMap<number, number>;
    apply(purchases: PurchaseRowView[]): PurchaseView[];
  };
  /** 库存品被待核对、待送货的单据占用的数量：库存品编号 → 千分之一的单位 */
  reservedUnits(store: Store, ids?: readonly number[]): ReadonlyMap<number, number>;
  /** 这张采购单有没有被单据引用 */
  purchaseReferenced(store: Store, purchaseId: number): boolean;
  /** 这几个库存品里被单据引用过的 */
  referencedStock(store: Store, ids: readonly number[]): ReadonlySet<number>;
  /** 按这份订货单登记的到货 */
  batchArrivals(store: Store, batchId: number): OrderBatchView['arrivals'];
  /** 这份订货单有没有登记过到货 */
  batchHasArrivals(store: Store, batchId: number): boolean;
  /** 单据的种类和单号：编号的文字形式 → 种类、单号 */
  documentNumbers(store: Store, ids: number[]): ReadonlyMap<string, { kind: string; number: string }>;
  /** 批量读完工单及生产任务，按完工单编号的文字形式索引 */
  productionFacts(store: Store, ids: readonly number[]): ReadonlyMap<string, ProductionFact>;
  /** 管理员解除采购明细和单据的关联 */
  detachPurchaseLines(store: Store, lineIds: number[], actor: Actor): void;
  /** 管理员改了库存品以后，已有单据跟着对齐（在保存的同一保存点里） */
  alignStock(store: Store, before: StockItemBaseView, after: StockItemBaseView, actor: Actor): void;
  /** 按订货单（或还没有订货单的采购单）登记一张到货单 */
  registerArrival(store: Store, target: { batchId: number } | { purchaseId: number }, raw: unknown, who: Actor | null | undefined): ReceiveResult;
};

export type OperationsRegistry = {
  /** 单据流转登记事实和连带（只登记一次，第二次报错） */
  registerFlow(hooks: FlowOperationsHooks): void;
};
