/**
 * 插座 operationsReads：采购库存给几家共用的只读窗口（单据流转、财务取数、数据管理、业务总览）：
 * 供应商名、采购明细、有关的采购单、库存品摘要；还有财务取数要的供应商选项、流水和结余（按日期段、截止点取）、盘点流水、送货出库。
 * 全是读，不改库；编号给空列表回空的。数量都是千分之一的整数（units）。
 * 实现（server/index.ts）标注这个类型；验收测试在 modules/operations/tests/sockets/。
 */
import type { DatabaseSync } from 'node:sqlite';
import type { movementSource, stockKind } from '../../shared/index.js';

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
/** 有关的采购单：挂这几张订单的，或这一张、这家供应商的、采购过这个库存品的 */
export type RelatedScope = { orderIds: readonly number[]; purchaseId?: number; supplierId?: number; stockId?: number };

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
  /** 有关的采购单编号，按编号排 */
  relatedPurchaseIds: (db: DatabaseSync, scope: RelatedScope) => number[];
  /** 这几个库存品和这几种产品的成品库存的版本、种类、单位（预览摘要用），按编号排 */
  stockDigestRows: (
    db: DatabaseSync, stockIds: readonly number[], productIds: readonly number[],
  ) => { id: number; version: number; kind: string; unit: string; product_id: number | null }[];
  /** 这条连接在游标以后增删改过的盘点流水编号；这条连接没装上记号是 null */
  changedAdjustments: (db: DatabaseSync, cursor: number) => string[] | null;
};
