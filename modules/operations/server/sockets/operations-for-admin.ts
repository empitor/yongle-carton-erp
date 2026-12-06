/**
 * 插座 operationsForAdmin：采购库存交给数据管理服务端的（数据管理里给助手的 records.* 查记录、改记录用）：
 * 库存品、流水、采购单的读法，供应商、采购单、库存品的保存和采购单状态动作，找流水和按往来单位筛库存品的几样，
 * 挑记录、搜记录用的版本号和名称、单号，按供应商名搜采购单（record-index.ts），供应商名、采购明细、有关的采购单、库存品摘要。
 * 实现（server/index.ts）标注这个类型；验收测试在 modules/operations/tests/sockets/。
 */
import type { DatabaseSync } from 'node:sqlite';
import type { Actor, Store } from '../../../core/server/index.js';
import type { RecordStatusAction } from '../../../sales/shared/index.js';
import type { MovementFilters, MovementView, PurchaseView, StockItemView, SupplierView } from '../../shared/index.js';
import type { Ids } from './ids.js';
import type { PurchaseLines, RelatedPurchaseIds, StockDigestRows, SupplierNames } from './shared-reads.js';

/** 版本号的共同几列：编号、版本、归档了是 1 */
type Version = { id: number; version: number; archived: number };

export type OperationsForAdmin = {
  /** 和库存页同一份读法：库存品（带结余、已安排、可用、在途）、流水（带来源单据的单号）、采购单；include 是含归档的 */
  stock: (store: Store) => {
    items: (include?: boolean, ids?: Ids) => StockItemView[];
    movements: (query?: MovementFilters) => MovementView[];
    purchases: (include?: boolean, ids?: Ids) => PurchaseView[];
    /** 库存品用过没有：有出入库流水是 moved，没流水但被单据、采购明细引用是 referenced；只回用过的 */
    usages: (ids: readonly number[]) => Map<number, 'moved' | 'referenced'>;
  };
  /** 和页面同一个保存服务：供应商、采购单、库存品（id 不给是新建），采购单状态动作（raw 是期望版本、请求编号和原因） */
  entries: (store: Store) => {
    saveSupplier: (raw: unknown, who: Actor | null | undefined, id?: number) => SupplierView;
    savePurchase: (raw: unknown, who: Actor | null | undefined, id?: number) => PurchaseView;
    saveItem: (raw: unknown, who: Actor | null | undefined, id?: number) => StockItemView;
    changePurchaseStatus: (id: number, action: RecordStatusAction, raw: unknown, who: Actor | null | undefined) => unknown;
  };
  /** 一条流水的库存品和日期（按它圈出那几笔，不读全部流水）；没有是 undefined */
  movementScope: (store: Store, id: string) => { itemId: number; start: string; end: string } | undefined;
  /** 订货单号：订货单编号 → 单号（含归档的）；编号给空列表回空的 */
  batchNumbers: (store: Store, ids: readonly number[]) => Map<number, string>;
  /** 采购明细各是哪家供应商的：明细编号 → 供应商编号 */
  suppliersOfPurchaseLines: (store: Store, lineIds: readonly number[]) => Map<number, number>;
  /** 客户、供应商、产品、库存品的版本号和名称（含归档的），按编号排 */
  namedVersions: (store: Store, table: 'customers' | 'suppliers' | 'products' | 'stock_items') => (Version & { name: string })[];
  /** 订单、采购单的版本号和单号（含归档的），按编号排 */
  numberedVersions: (store: Store, table: 'orders' | 'purchases') => (Version & { number: string })[];
  /** 库存品按往来单位筛（和库存列表同一套）：原材料看从这个供应商采购过的，成品看产品所属客户；没给条件是 null */
  stockIdsOfParty: (store: Store, party: { supplierId?: number | null; customerId?: number | null }) => Set<number> | null;
  /** 采购单上存的供应商名里有这段文字的采购单编号（含归档的，不分大小写） */
  purchaseIdsBySupplierName: (db: DatabaseSync, text: string) => number[];
  /** 供应商名称（形状见 shared-reads.ts，下同） */
  supplierNames: SupplierNames;
  /** 采购明细 */
  purchaseLines: PurchaseLines;
  /** 有关的采购单编号 */
  relatedPurchaseIds: RelatedPurchaseIds;
  /** 库存品摘要 */
  stockDigestRows: StockDigestRows;
};
