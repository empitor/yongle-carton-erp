/**
 * 插座 operationsForFlow：采购库存交给单据流转服务端的。删除连带里的流水和编号、预览的引用快照、采购明细归哪张订单，
 * 订货单的到货安排，单据流转交给助手的工具和卡片要读的库存品、供应商名和成品批次；
 * 单据核对、确认、撤销、更正要的库存读法（stock）、订货单读法（batches），按库读的采购明细原文和关联、已到货缓存、订货单成员、
 * 版本号、来源流水和体检合计，供应商名、采购明细、有关的采购单、库存品摘要；写流水、版本号、采购明细的写函数（ledger）；
 * 单据流转启动时登记一次的单据事实和连带（registerFlow）。单据流转只经这一个插座用采购库存的服务端。
 * 实现（server/index.ts）标注这个类型；验收测试在 modules/operations/tests/sockets/。
 */
import type { DatabaseSync } from 'node:sqlite';
import type { Actor, DeletionGraph, DeletionRow, Store } from '../../../core/server/index.js';
import type { ApiJson } from '../../../core/shared/index.js';
import type { z } from 'zod';
import type {
  BatchSourceLine, OperationsApi, OrderBatchView, PurchaseRowView, PurchaseView, ScheduleEntry, StockBatchesResponse, StockItemView,
} from '../../shared/index.js';
import type { arrivalItemSchema } from '../../shared/operations.js';
import type { MovementBaseView } from '../../shared/operations-views.js';
import type { OrderBatchBaseView, PurchaseLinesSource, StockItemBaseView } from './base-views.js';
import type { Ids } from './ids.js';
import type { PurchaseLines, RelatedPurchaseIds, StockDigestRows, SupplierNames } from './shared-reads.js';

/** 删除图里一张表这次删掉的编号 */
type DeletedIds = ReturnType<DeletionGraph['ids']>;
/** 一条引用的快照：表、编号、版本、归档没有（预览摘要按它比引用的记录变没变） */
type Snapshot = (store: Store, id: number) => readonly [table: string, id: number, version: number | undefined, archived: boolean];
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
/** 流水表的一整行（列名是库里的；和流水列表基本视图的前半段同一份） */
type StoredMovement = Pick<
  MovementBaseView,
  | 'seq' | 'id' | 'item_id' | 'action' | 'delta_units' | 'before_units' | 'after_units' | 'source_kind' | 'source_id'
  | 'purchase_line_id' | 'customer_order_id' | 'date' | 'notes' | 'actor_id' | 'actor_name' | 'created_at'
>;
/** 按来源（和库存品）合计的流水：净额、笔数 */
type SourceTotal = { name: string; unit: string; sourceId: string; units: number; count: number };
type Versioned = { id: number; version: number };

/** 要写的一笔流水：数量都是千分之一的整数；action 是 in、out、purchase、adjust 等 */
export type MovementInput = {
  stockId: number;
  action: string;
  delta: number;
  before: number;
  after: number;
  sourceKind: string;
  sourceId: string | null;
  purchaseLineId?: number | null;
  orderId?: number | null;
  date: string;
  notes: string;
  actor: Actor;
};
/** 库存品档案里跟到采购明细上的内容 */
export type StockLineContent = Pick<
  StockItemBaseView, 'name' | 'unit' | 'specification' | 'length' | 'width' | 'height' | 'dimensionUnit' | 'material' | 'flute' | 'notes'
>;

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
  /** 采购明细的原文（document 列）、所在采购单和数量，按编号排 */
  purchaseLineDocuments: (
    db: DatabaseSync, ids: readonly number[],
  ) => { id: number; purchase_id: number; quantity_units: number; document: string }[];
  /** 采购明细挂的库存品、订单：按明细编号或按采购单，按编号排 */
  purchaseLineLinks: (
    db: DatabaseSync, scope: { lineIds: readonly number[] } | { purchaseIds: readonly number[] },
  ) => { id: number; stock_item_id: number | null; purchase_id: number; customer_order_id: number | null }[];
  /** 采购明细存的已到货（缓存）；不给采购单是全部，按编号排 */
  purchaseLineReceived: (db: DatabaseSync, purchaseIds?: readonly number[]) => { id: number; purchase_id: number; received_units: number }[];
  /** 订货单里有哪些采购单 */
  batchMembers: (db: DatabaseSync, batchIds: readonly number[]) => { batch_id: number; purchase_id: number }[];
  /** 这种原材料（rawStockKey）的库存品编号和版本；没有是 undefined */
  stockVersionForRaw: (db: DatabaseSync, rawKey: string) => Versioned | undefined;
  /** 供应商、采购单、库存品的版本号，按编号排 */
  versionsFor: (db: DatabaseSync, table: 'suppliers' | 'purchases' | 'stock_items', ids: readonly number[]) => Versioned[];
  /** 这个库存品最近 5 次出库的备注（空的不算），新的在前 */
  recentOutboundNotes: (db: DatabaseSync, stockId: number) => string[];
  /** 这些来源（种类、编号）下的流水，按登记先后 */
  sourceMovements: (db: DatabaseSync, q: { kinds: readonly string[]; ids: readonly string[] }) => StoredMovement[];
  /** 一张单据的流水按库存品合计：库存品编号 → 净额，按首次出现的先后 */
  sourceTotals: (db: DatabaseSync, kind: string, id: string) => Map<number, number>;
  /** 这些来源下的流水按单据和库存品合计（体检核对冲平、没流水用） */
  sourceMovementTotals: (db: DatabaseSync, q: { kinds: readonly string[]; ids: readonly string[] }) => SourceTotal[];
  /** 这几种来源下挂了编号的全部流水，按单据和库存品合计 */
  kindMovementTotals: (db: DatabaseSync, kinds: readonly string[]) => SourceTotal[];
  /** 这些来源种类里挂的编号不在 ids 里（含没挂的）的流水，按库存品合计、按名称排 */
  orphanMovementTotals: (
    db: DatabaseSync, q: { kinds: readonly string[]; ids: readonly string[] },
  ) => { name: string; unit: string; units: number; count: number }[];
  /** 逐笔重算前后结余对不上的库存品：对不上的笔数、按流水合计的库存、最后一笔记的结余，按名称排 */
  ledgerMismatches: (db: DatabaseSync) => { name: string; unit: string; wrong: number; units: number; recorded: number }[];
  /** 供应商名称（形状见 shared-reads.ts，下同） */
  supplierNames: SupplierNames;
  /** 采购明细 */
  purchaseLines: PurchaseLines;
  /** 有关的采购单编号 */
  relatedPurchaseIds: RelatedPurchaseIds;
  /** 库存品摘要 */
  stockDigestRows: StockDigestRows;
  /**
   * 写流水、重算结余、留修订、改挂，库存品、采购单、订货单的版本号，采购明细的关联、已到货和内容
   * （只有采购库存写这几张表；都在调用方的事务里）
   */
  ledger: {
    /** 库存数量（千分整数）能存的上限，和流水表的 CHECK 一致；结余超过它不许记 */
    maxUnits: number;
    /** 写一笔流水，返回流水号；库存品版本号由调用方另换 */
    insertMovement: (store: Store, m: MovementInput) => string;
    /** 按入账顺序重算每个库存品流水的前后结余，只改对不上的；会变负时调 negative 报错 */
    rebalanceMovements: (store: Store, negative: (itemName: string) => never) => void;
    /** 改写、删除一笔流水前留下原值和要改成的值（删除时 after 是 null） */
    recordMovementRevision: (
      store: Store, actor: { id: string; name: string }, reason: string, before: Record<string, unknown>, after: Record<string, unknown> | null,
    ) => void;
    /** 流水改挂到另一张单据、订单名下；sourceId 给 null 是不再挂单据，notes 给了一起换 */
    relinkMovement: (store: Store, id: string, to: { sourceKind: string; sourceId: string | null; orderId: number | null; notes?: string }) => void;
    /** 管理员解除采购明细关联：先记修订，再去掉流水上的关联 */
    detachPurchaseLineMovements: (store: Store, purchaseLineId: number, actor: Actor) => void;
    /** 管理员改了库存品档案：采购明细里的库存品内容跟着对齐 */
    alignPurchaseLinesForStock: (store: Store, stockId: number, content: StockLineContent) => void;
    /** 库存品版本号加一 */
    touchStockItems: (store: Store, ids: Iterable<number>) => void;
    /** 采购单版本号加一；给 at 时同时改更新时间 */
    touchPurchases: (store: Store, ids: Iterable<number>, at?: string) => void;
    /** 订货单版本号加一 */
    touchOrderBatch: (store: Store, id: number, at: string) => void;
    /** 采购明细关联的库存品 */
    setPurchaseLineStock: (store: Store, purchaseLineId: number, stockId: number | null) => void;
    /** 采购明细的已到货缓存 */
    setPurchaseLineReceived: (store: Store, purchaseLineId: number, receivedUnits: number) => void;
    /** 采购明细的已到货清零 */
    resetPurchaseLineReceived: (store: Store, purchaseLineId: number) => void;
    /** 读一行采购明细的内容（document 列；读不出来按库里的数据报） */
    readPurchaseLineDocument: (text: string, lineId: number) => StockLineContent & {
      unitPrice: string | null;
      priceBasis: 'quantity' | 'area';
    };
  };
  /**
   * 单据流转启动时登记单据事实和连带（只登记一次，第二次报错）：采购库存的完整视图、保存和登记到货按它取到货、占用、引用、
   * 完工单这些单据流转的事实
   */
  registerFlow: (hooks: FlowOperationsHooks) => void;
};
