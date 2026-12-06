/**
 * 形状（不是插座）：几家插座都有的读法，实现各一份，形状只写这里：
 * 供应商名（operationsForFinanceFacts、operationsForFlow）、采购明细（同这两家）、订货单号（operationsForDocuments、operationsForFlow）、
 * 有关的采购单（operationsForAdmin、operationsForFlow、operationsForOverview）、库存品摘要（operationsForAdmin、operationsForFlow）。
 * 全是读，不改库；编号给空列表回空的。数量都是千分之一的整数（units）。
 */
import type { DatabaseSync } from 'node:sqlite';
import type { Store } from '../../../core/server/index.js';

/** 有关的采购单：挂这几张订单的，或这一张、这家供应商的、采购过这个库存品的 */
export type RelatedScope = { orderIds: readonly number[]; purchaseId?: number; supplierId?: number; stockId?: number };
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

/** 供应商名称（含归档的）：编号 → 名称，找不到的不在里面 */
export type SupplierNames = <K extends number | string>(db: DatabaseSync, ids: readonly K[]) => Map<K, string>;
/** 订货单号：订货单编号 → 单号（含归档的） */
export type BatchNumbers = (store: Store, ids: readonly number[]) => Map<number, string>;
/** 采购明细：明细编号 → 所在采购单、数量、内容、金额 */
export type PurchaseLines = (db: DatabaseSync, ids: readonly number[]) => Map<number, PurchaseLineFact>;
/** 有关的采购单编号，按编号排 */
export type RelatedPurchaseIds = (db: DatabaseSync, scope: RelatedScope) => number[];
/** 这几个库存品和这几种产品的成品库存的版本、种类、单位（预览摘要用），按编号排 */
export type StockDigestRows = (
  db: DatabaseSync, stockIds: readonly number[], productIds: readonly number[],
) => { id: number; version: number; kind: string; unit: string; product_id: number | null }[];
