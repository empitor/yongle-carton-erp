/**
 * 插座 operationsForOverview：采购库存交给业务总览服务端的：首页和工作台的库存品、流水、采购单视图，当天入库流水条数，
 * 还没到齐的订货单，产品对应的成品库存品；订单和采购单的关联、采购单张数、今日页和经营概况要的采购单编号、结余为 0 的原材料，有关的采购单。
 * 实现（server/index.ts）标注这个类型；验收测试在 modules/operations/tests/sockets/。
 */
import type { DatabaseSync } from 'node:sqlite';
import type { Store } from '../../../core/server/index.js';
import type { MovementFilters, MovementView, PurchaseView, StockItemView, purchaseBusinessStatuses } from '../../shared/index.js';
import type { OrderBatchBaseView } from './base-views.js';
import type { Ids } from './ids.js';
import type { RelatedPurchaseIds } from './shared-reads.js';

/** 订单和采购单的关联：给了哪样只看哪样，都不给是全部 */
export type LinkScope = { orderIds?: readonly number[]; purchaseIds?: readonly number[] };
/** 日期段，两头都可空（不限） */
export type DateRange = { start?: string; end?: string };
type PurchaseStatus = (typeof purchaseBusinessStatuses)[number];

export type OperationsForOverview = {
  /** 订单和采购单的关联（采购单或明细挂的订单），按采购单、订单排 */
  purchaseOrderLinks: (db: DatabaseSync, scope?: LinkScope) => { purchase_id: number; order_id: number }[];
  /** 这个状态的采购单有几张；includeArchived 是含归档的 */
  countPurchases: (store: Store, q: { status: PurchaseStatus; includeArchived: boolean }) => number;
  /** 今日页要的采购单编号（不含归档的）：待订货的，已订货、预计 date 或更早到、还没到齐的 */
  openPurchaseIds: (store: Store, date: string) => number[];
  /** 经营概况要的采购单编号：current 是没归档的、这段时间下单的和可能还没到齐的，archived 是这段时间下单、已归档的 */
  periodPurchaseIds: (store: Store, range: DateRange) => { current: number[]; archived: number[] };
  /** 结余为 0 的原材料编号（没有流水也算，含归档的） */
  emptyRawIds: (store: Store) => number[];
  /** 有关的采购单编号（形状见 shared-reads.ts） */
  relatedPurchaseIds: RelatedPurchaseIds;
  /** 库存和采购的读法 */
  stock: (store: Store) => {
    views: {
      /** 库存品完整视图（带已占用、可用）；include 是含归档的 */
      items: (include?: boolean, ids?: Ids) => StockItemView[];
      /** 采购单完整视图（带到货）；include 是含归档的 */
      purchases: (include?: boolean, ids?: Ids, supplierIds?: Ids) => PurchaseView[];
      /** 库存流水（带来源单据的单号）；page 只取一段，withoutItems 不列这几个库存品的 */
      movements: (
        query?: MovementFilters, page?: { offset?: number; limit?: number; withoutItems?: readonly number[] },
      ) => MovementView[];
      /** 内容读不出来、列表里跳过的库存品编号 */
      skippedItems: () => number[];
    };
    /** 符合条件的流水条数；inbound 只数入库方向（数量为 0 的也算），sourceKinds 只数这几种来源 */
    movementCount: (query?: MovementFilters, extra?: { inbound?: boolean; sourceKinds?: readonly string[] }) => number;
  };
  /** 还没到齐的订货单（带到货进度） */
  openBatches: (store: Store) => OrderBatchBaseView[];
  /**
   * 今日页“今天要到”：截止日是这天、还没到齐的段，加上已过截止日还没到齐的（逾期，排在前面，再按截止日先后）。
   * batches 是还没到齐的订货单（openBatches）；逾期按传进来的 date 算
   */
  dueSegments: (
    batches: {
      id: number;
      number: string;
      supplierName: string;
      rows: { name: string; unit: string; schedule: { dueDate: string | null; remainingUnits: number }[] }[];
    }[],
    date: string,
  ) => {
    batchId: number;
    batchNumber: string;
    supplierName: string;
    name: string;
    unit: string;
    dueDate: string;
    remainingUnits: number;
    overdue: boolean;
  }[];
  /** 这些产品的成品库存品编号（归档的也算） */
  finishedIdsOfProducts: (store: Store, productIds: readonly number[]) => number[];
};
