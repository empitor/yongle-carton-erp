/**
 * 插座 operationsForFlow：采购库存交给单据流转服务端的。删除连带里的流水和编号、预览的引用快照、采购明细归哪张订单，
 * 订货单的到货安排，以及单据流转交给助手的工具和卡片要读的库存品、供应商名和成品批次。
 * 实现（server/index.ts）标注这个类型；验收测试在 modules/operations/tests/sockets/。
 */
import type { DeletionGraph, DeletionRow, Store } from '../../../core/server/index.js';
import type { ScheduleEntry, StockBatchesResponse, StockItemBaseView, StockItemView } from '../../shared/index.js';

/** 删除图里一张表这次删掉的编号 */
type DeletedIds = ReturnType<DeletionGraph['ids']>;
/** 一条引用的快照：表、编号、版本、归档没有（预览摘要按它比引用的记录变没变） */
type Snapshot = (store: Store, id: number) => readonly [table: string, id: number, version: number | undefined, archived: boolean];

export type OperationsForFlow = {
  /** 采购明细归哪张客户订单：明细自己写了的优先，否则按采购单的；采购单不在是 null */
  lineOrderId: (
    purchase: { customerOrderId: number | null; lines: readonly { id: number; customerOrderId: number | null }[] } | null | undefined,
    lineId: number | null | undefined,
  ) => number | null;
  /** 删单据时流水怎么连带 */
  movementDeletion: {
    /** 来源（单据、采购退货）删掉的流水：按删除的处理方式删掉或改成维护来源 */
    unlinkSources: (g: DeletionGraph, documentIds: ReadonlySet<unknown>, returnIds: ReadonlySet<unknown>) => void;
    /** 这次删掉的流水编号 */
    ids: (g: Pick<DeletionGraph, 'ids'>) => DeletedIds;
    /** 一张单据删掉的流水是出库、入库还是都有；没有是 undefined */
    removedForDocument: (context: { deleted(table: string): readonly DeletionRow[] }, documentId: number) => 'both' | 'out' | 'in' | undefined;
  };
  /** 这次删掉的库存品、供应商、采购单、采购明细编号 */
  deletionIds: (graph: Pick<DeletionGraph, 'ids'>) => {
    readonly stocks: DeletedIds;
    readonly suppliers: DeletedIds;
    readonly purchases: DeletedIds;
    readonly purchaseLines: DeletedIds;
  };
  /** 预览摘要里引用的供应商、采购单、库存品的快照，库存品归档没有 */
  referenceSnapshots: { supplier: Snapshot; purchase: Snapshot; stock: Snapshot; stockArchived: (store: Store, id: number) => boolean };
  /** 订货单存的到货安排读成一段段的安排（读不出来按坏数据报，说是哪份订货单） */
  readBatchSchedule: (text: string, batchId: number) => ScheduleEntry[];
  /** 没归档的库存品完整视图（带已占用、可用）；给了编号只读这几个 */
  stockItems: (store: Store, ids?: number | readonly number[]) => StockItemView[];
  /** 按编号读一个库存品的基本视图（名称、单位等），含归档的；没有是 undefined */
  stockItem: (store: Store, id: number) => StockItemBaseView | undefined;
  /** 供应商的名称，含归档的；没有是 undefined */
  supplierName: (store: Store, id: number) => string | undefined;
  /** 一种成品库存的分批（完工批次、估计还剩） */
  stockBatches: (store: Store, stockId: number, options: { allDepleted?: boolean }) => StockBatchesResponse;
  /** 产品对应的成品库存品编号（没有报 404） */
  finishedStockOfProduct: (store: Store, productId: number) => number;
  /** 这几种产品的成品库存品编号 */
  finishedIdsOfProducts: (store: Store, productIds: readonly number[]) => number[];
  /** 订了这几种产品的订单编号 */
  orderIdsOfProducts: (store: Store, productIds: readonly number[]) => number[];
};
