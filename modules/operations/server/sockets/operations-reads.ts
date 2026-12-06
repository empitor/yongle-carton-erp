/**
 * 插座 operationsReads：采购库存给几家共用的只读窗口（单据流转、财务取数、数据管理、业务总览）：
 * 供应商名、采购单和明细的关联与到货、流水和结余（财务按日期段、截止点取，体检按来源合计）、库存品的版本号。
 * 全是读，不改库；编号给空列表回空的。数量都是千分之一的整数（units）。
 * 实现（server/index.ts）标注这个类型；验收测试在 modules/operations/tests/sockets/。
 */
import type { DatabaseSync } from 'node:sqlite';
import type { Store } from '../../../core/server/index.js';
import type { movementSource, purchaseBusinessStatuses, stockKind } from '../../shared/index.js';
import type { MovementBaseView } from '../../shared/operations-views.js';

/** 流水来源种类（manual、flow_arrival……） */
export type MovementOrigin = (typeof movementSource)[keyof typeof movementSource];
type MovementSign = 'in' | 'out';
type StockKind = (typeof stockKind.values)[number];
/** 截止点：这个时间、这个行号以前登记的流水（财务补扫开始时记下，补扫期间新登记的不算） */
export type Cutoff = { ranAt: string; maxRowid: number };
/** 去掉这些来源（种类和编号都对上）的流水 */
export type SourceExclusion = { kinds: readonly MovementOrigin[]; ids: readonly string[] };
/** 去掉某种来源的流水：sign 只去入库或出库，stockKind 只去原材料或成品 */
type MovementExclusion = { origin: MovementOrigin; sign?: MovementSign; stockKind?: StockKind };
/**
 * 流水按日期段（两头都含）或某日以前（不含当天）读；after 只要截止点以后登记的，cutoff 只要截止点以前的，
 * extraIds 另外带上这几条（不看日期），excludeSources、exclude 去掉的不要
 */
export type MovementQuery = ({ dateRange: { from: string; to: string }; before?: never } | { before: string; dateRange?: never }) & {
  after?: Cutoff;
  cutoff?: Cutoff;
  extraIds?: readonly string[];
  excludeSources?: SourceExclusion;
  exclude?: readonly MovementExclusion[];
};
type BalanceScope = { before: string; cutoff?: Cutoff; excludeSources?: SourceExclusion };
/** 某日以前的结余，只要 eligibleThrough 那天（含）以前有过流水的库存品 */
export type EligibleBalanceQuery = BalanceScope & { eligibleThrough: string; nonzeroOnly?: never };
/** 某日以前的结余，只要不是 0 的 */
export type NonzeroBalanceQuery = BalanceScope & { nonzeroOnly: true; eligibleThrough?: never };
/** 找原来那几笔流水：哪张单据、哪个库存品、哪种来源、入库还是出库 */
export type OriginalMovementKey = { sourceId: string; itemId: number; origin: MovementOrigin; sign: MovementSign };
/** 订单和采购单的关联：给了哪样只看哪样，都不给是全部 */
export type LinkScope = { orderIds?: readonly number[]; purchaseIds?: readonly number[] };
/** 有关的采购单：挂这几张订单的，或这一张、这家供应商的、采购过这个库存品的 */
export type RelatedScope = { orderIds: readonly number[]; purchaseId?: number; supplierId?: number; stockId?: number };
/** 日期段，两头都可空（不限） */
export type DateRange = { start?: string; end?: string };
type PurchaseStatus = (typeof purchaseBusinessStatuses)[number];

/** 一笔流水带库存品的名称、种类、单位、成品对应的产品 */
type MovementRow = {
  id: string;
  item_id: number;
  delta_units: number;
  source_kind: string;
  source_id: string | null;
  date: string;
  customer_order_id: number | null;
  notes: string;
  stock_name: string;
  kind: StockKind;
  unit: string;
  product_id: number | null;
};
/** 流水表的一整行（列名是库里的；和流水列表基本视图的前半段同一份） */
type StoredMovement = Pick<
  MovementBaseView,
  | 'seq' | 'id' | 'item_id' | 'action' | 'delta_units' | 'before_units' | 'after_units' | 'source_kind' | 'source_id'
  | 'purchase_line_id' | 'customer_order_id' | 'date' | 'notes' | 'actor_id' | 'actor_name' | 'created_at'
>;
/** 库存品表的一整行加结余（qty）和种类 */
type EligibleBalance = {
  id: number;
  name: string;
  unit: string;
  product_id: number | null;
  raw_key: string | null;
  version: number;
  created_at: string;
  updated_at: string;
  document: string;
  kind: StockKind;
  qty: number;
};
/** 采购明细存的内容（品名、规格、尺寸、材质、楞型、备注、单价和计价方式） */
type PurchaseLineItem = {
  name: string;
  unit: string;
  specification: string;
  length: number | null;
  width: number | null;
  height: number | null;
  dimensionUnit: 'mm' | 'cm' | null;
  material: string;
  flute: string;
  notes: string;
  unitPrice: string | null;
  priceBasis: 'quantity' | 'area';
};
/** 一行采购明细：哪张采购单、数量、内容、算好的金额文字（没价时 null） */
type PurchaseLineFact = { purchaseId: number; purchaseNumber: string; quantityUnits: number; item: PurchaseLineItem; amount: string | null };
/** 按来源（和库存品）合计的流水：净额、笔数 */
type SourceTotal = { name: string; unit: string; sourceId: string; units: number; count: number };
type Versioned = { id: number; version: number };

export type OperationsReads = {
  /** 供应商名称（含归档的）：编号 → 名称，找不到的不在里面 */
  supplierNames: <K extends number | string>(db: DatabaseSync, ids: readonly K[]) => Map<K, string>;
  /** 没归档的供应商，新的在前 */
  supplierOptions: (db: DatabaseSync) => { id: number; name: string }[];
  /** 采购明细：明细编号 → 所在采购单、数量、内容、金额 */
  purchaseLines: (db: DatabaseSync, ids: readonly number[]) => Map<number, PurchaseLineFact>;
  /** 盘点流水的表头（版本是修订次数加 1），按登记顺序；给了 ids 只看这几条 */
  adjustmentHeads: (db: DatabaseSync, ids?: readonly string[]) => { id: string; version: number; date: string }[];
  /** 盘点流水的单号（品名、规格、增减、单位）和原文，按 ids 的先后 */
  adjustmentTexts: (
    db: DatabaseSync, ids: readonly string[],
  ) => { id: string; version: number; date: string; number: string | null; at: string; text: string }[];
  /** 这几张单据最后一次冲回流水的日期：单据编号 → 日期 */
  latestReversalDates: (db: DatabaseSync, sourceIds: readonly string[]) => Map<string, string>;
  /** 按日期段或某日以前读流水，按日期、行号排 */
  movements: (db: DatabaseSync, q: MovementQuery) => MovementRow[];
  /** 某日以前的结余：两种问法，回的形状不同 */
  balances: {
    (db: DatabaseSync, q: EligibleBalanceQuery): EligibleBalance[];
    (db: DatabaseSync, q: NonzeroBalanceQuery): { stockId: number; name: string; unit: string; quantity: number }[];
  };
  /** 按键找原来那几笔流水，和 keys 一一对应（找不到的是空列表） */
  originalMovements: (db: DatabaseSync, keys: readonly OriginalMovementKey[]) => MovementRow[][];
  /** end 那天（含）以前冲回过这几种库存品的单据和库存品 */
  reversalsThrough: (
    db: DatabaseSync, q: { stockIds: readonly number[]; end: string; cutoff?: Cutoff },
  ) => { sourceId: string; itemId: number }[];
  /** date 那天（含）以前的盘点流水编号 */
  adjustmentIdsThrough: (db: DatabaseSync, date: string) => string[];
  /** 流水表现在最大的行号（没有流水是 0） */
  maxMovementRowid: (db: DatabaseSync) => number;
  /** 这个月（YYYY-MM）有出库流水的送货单编号 */
  deliverySourceIds: (db: DatabaseSync, month: string) => string[];
  /** 这几张送货单这个月的出库，按订单、产品、库存品合计（数量是正的） */
  deliveryTotals: (
    db: DatabaseSync, month: string, sourceIds: readonly string[],
  ) => { orderId: number | null; productId: number | null; itemId: number; unit: string; quantity: number }[];
  /** 订单和采购单的关联（采购单或明细挂的订单），按采购单、订单排 */
  purchaseOrderLinks: (db: DatabaseSync, scope?: LinkScope) => { purchase_id: number; order_id: number }[];
  /** 有关的采购单编号，按编号排 */
  relatedPurchaseIds: (db: DatabaseSync, scope: RelatedScope) => number[];
  /** 这个状态的采购单有几张；includeArchived 是含归档的 */
  countPurchases: (store: Store, q: { status: PurchaseStatus; includeArchived: boolean }) => number;
  /** 今日页要的采购单编号（不含归档的）：待订货的，已订货、预计 date 或更早到、还没到齐的 */
  openPurchaseIds: (store: Store, date: string) => number[];
  /** 采购单上存的供应商名里有这段文字的采购单编号（含归档的，不分大小写） */
  purchaseIdsBySupplierName: (db: DatabaseSync, text: string) => number[];
  /** 经营概况要的采购单编号：current 是没归档的、这段时间下单的和可能还没到齐的，archived 是这段时间下单、已归档的 */
  periodPurchaseIds: (store: Store, range: DateRange) => { current: number[]; archived: number[] };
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
  /** 这几个库存品和这几种产品的成品库存的版本、种类、单位（预览摘要用），按编号排 */
  stockDigestRows: (
    db: DatabaseSync, stockIds: readonly number[], productIds: readonly number[],
  ) => { id: number; version: number; kind: string; unit: string; product_id: number | null }[];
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
  /** 结余为 0 的原材料编号（没有流水也算，含归档的） */
  emptyRawIds: (store: Store) => number[];
  /** 这条连接在游标以后增删改过的盘点流水编号；这条连接没装上记号是 null */
  changedAdjustments: (db: DatabaseSync, cursor: number) => string[] | null;
};
