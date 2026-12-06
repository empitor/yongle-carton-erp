/**
 * 插座 operationsForFlow：采购库存交给单据流转服务端的。删除连带里的流水和编号、预览的引用快照、采购明细归哪张订单，
 * 订货单的到货安排，单据流转交给助手的工具和卡片要读的库存品、供应商名和成品批次；
 * 单据核对、确认、撤销、更正要的库存读法（stock）、订货单读法（batches）；写流水、版本号、采购明细的写函数另在 stockLedger。
 * 实现（server/index.ts）标注这个类型；验收测试在 modules/operations/tests/sockets/。
 */
import type { Actor, DeletionGraph, DeletionRow, Store } from '../../../core/server/index.js';
import type { z } from 'zod';
import type {
  BatchSourceLine, OrderBatchView, PurchaseRowView, PurchaseView, ScheduleEntry, StockBatchesResponse, StockItemView,
} from '../../shared/index.js';
import type { arrivalItemSchema } from '../../shared/operations.js';
import type { OrderBatchBaseView, StockItemBaseView } from '../../shared/operations-views.js';
import type { PurchaseLinesSource } from '../../shared/order-batch.js';
import type { Ids } from './ids.js';

/** 删除图里一张表这次删掉的编号 */
type DeletedIds = ReturnType<DeletionGraph['ids']>;
/** 一条引用的快照：表、编号、版本、归档没有（预览摘要按它比引用的记录变没变） */
type Snapshot = (store: Store, id: number) => readonly [table: string, id: number, version: number | undefined, archived: boolean];
/** 按编号读：一个编号或几个；不给是全部 */
/** 订货单表的一行 */
type BatchHead = {
  id: number;
  number: string;
  supplier_id: number;
  order_date: string;
  schedule: string;
  notes: string;
  version: number;
  actor_id: string;
  actor_name: string;
  created_at: string;
  updated_at: string;
};
/** 合并订货单行要的采购单：明细加基础状态、归档没有（完整视图就是） */
type SourcePurchase = PurchaseLinesSource & { baseStatus: string; archived: boolean };
/** 到货明细里的原材料内容（没选库存品时按它认已有的或新建） */
type ArrivalItem = z.output<typeof arrivalItemSchema>;

export type OperationsForFlow = {
  /** 单据核对、确认、撤销要读的库存（store 是这次的业务库，读法和库存页同一份） */
  stock: (store: Store) => {
    /** 库存品基本视图（结余、在途）；include 是含归档的 */
    items: (include?: boolean, ids?: Ids) => StockItemBaseView[];
    /** 一个库存品现在的结余（千分之一的单位） */
    balance: (id: number) => number;
    /** 这个产品的成品库存（归档的也算）；没有是 null */
    productStock: (productId: number) => { id: number; name: string; archived: boolean } | null;
    /** 采购单的基本视图；receivedOf 给了按它取每行已到货，不给读明细的缓存 */
    purchases: (
      include?: boolean, ids?: Ids, supplierIds?: Ids, receivedOf?: (purchaseIds: number[]) => ReadonlyMap<number, number>,
    ) => PurchaseRowView[];
    /** 供应商名称；include 是含归档的，没有是 undefined */
    supplierName: (id: number, include?: boolean) => string | undefined;
    /**
     * 完工入哪个成品库存：一个产品只有一个，没有按产品建、归档了就恢复；expected 给了必须就是它。
     * document 是哪张单据（写进审计）
     */
    finishedStockFor: (
      productId: number, who: Actor | null | undefined, expected?: number | null, document?: string,
    ) => { item: StockItemBaseView; created: boolean; restored: boolean };
    /** 到货没选库存品的原材料入哪个：一样的（归档的也算）就用它、归档的恢复，没有就建 */
    rawStockFor: (item: ArrivalItem, who: Actor | null | undefined, document?: string) => StockItemBaseView;
    /** 到货没选库存品的原材料会入到哪个已有的（只读）；没有是 null */
    rawStockMatch: (item: ArrivalItem) => { id: number; name: string; archived: boolean; balanceUnits: number } | null;
    /** 一种成品库存的分批（完工批次、估计还剩） */
    stockItemBatches: (stockId: number, options?: { allDepleted?: boolean }) => StockBatchesResponse;
    /** 完整视图：订货单详情、库存品（带已占用、可用）、采购单（带到货） */
    views: {
      batch: (id: number) => OrderBatchView;
      items: (include?: boolean, ids?: Ids) => StockItemView[];
      purchases: (include?: boolean, ids?: Ids, supplierIds?: Ids) => PurchaseView[];
    };
  };
  /** 登记到货、核对到货单要的订货单读法和补建 */
  batches: (store: Store) => {
    /** 订货单表的一行；没有是 undefined */
    head: (id: number) => BatchHead | undefined;
    /** 有没有这份订货单 */
    has: (id: number) => boolean;
    /** 采购单所在的订货单编号；不在订货单里是 null */
    batchIdOf: (purchaseId: number) => number | null;
    /** 订货单里的采购单编号 */
    memberIds: (batchId: number) => number[];
    /** 采购单还没有订货单（功能上线前订的）就补建一份，有就用它 */
    ensureFor: (purchaseId: number, who: Actor | null | undefined) => OrderBatchBaseView;
    /** 合并成订货单行之前的采购明细（按采购单先后） */
    sourceLines: (purchases: readonly SourcePurchase[]) => BatchSourceLine[];
  };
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
