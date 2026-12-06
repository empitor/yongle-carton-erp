import { rows } from '../../schema/rows.js';
import type { DatabaseSync } from 'node:sqlite';
import { z } from 'zod';
import type { purchaseBusinessStatuses } from '../../shared/index.js';
import { operationsSharedForFlow } from '../../shared/index.js';
import { quantityString } from '../../../core/shared/index.js';
import { count, many, type Store } from '../../../core/server/index.js';
import { readPurchaseLineDocument } from './ledger.js';
import { purchaseOrderLinkSql } from './purchase-rows.js';

const purchaseLine = rows.purchase_lines.pick({ id: true, purchase_id: true, quantity_units: true, document: true })
  .extend({ number: rows.purchases.shape.number });
const lineSupplier = purchaseLine.pick({ id: true }).extend({ supplierId: rows.purchases.shape.supplier_id });

type PurchaseLineFact = {
  purchaseId: number;
  purchaseNumber: string;
  quantityUnits: number;
  item: ReturnType<typeof readPurchaseLineDocument>;
  amount: ReturnType<typeof operationsSharedForFlow.purchaseLineAmount>;
};

export function purchaseLines(db: DatabaseSync, ids: readonly number[]): Map<number, PurchaseLineFact> {
  if (!ids.length) return new Map();
  const found = many(
    db, purchaseLine,
    `SELECT l.id,l.purchase_id,l.quantity_units,l.document,p.number
      FROM purchase_lines l JOIN purchases p ON p.id=l.purchase_id WHERE l.id IN (SELECT value FROM json_each(?))`,
    JSON.stringify(ids),
  );
  return new Map(found.map((line) => {
    const item = readPurchaseLineDocument(line.document, line.id);
    const amount = operationsSharedForFlow.purchaseLineAmount({ ...item, quantity: quantityString(line.quantity_units) });
    return [line.id, { purchaseId: line.purchase_id, purchaseNumber: line.number, quantityUnits: line.quantity_units, item, amount }];
  }));
}

export function suppliersOfPurchaseLines(db: DatabaseSync, lineIds: readonly number[]): Map<number, number> {
  if (!lineIds.length) return new Map();
  const found = many(
    db, lineSupplier,
    `SELECT l.id,p.supplier_id AS supplierId FROM purchase_lines l
      JOIN purchases p ON p.id=l.purchase_id WHERE l.id IN (SELECT value FROM json_each(?))`,
    JSON.stringify(lineIds),
  );
  return new Map(found.map((r) => [r.id, r.supplierId]));
}

const purchaseIdRow = rows.purchases.pick({ id: true });
const lineLink = rows.purchase_lines.pick({ id: true, stock_item_id: true, purchase_id: true, customer_order_id: true });
const purchaseLink = z.object({ purchase_id: z.number(), order_id: z.number() });

type DateRange = { start?: string; end?: string };
type LinkScope = { orderIds?: readonly number[]; purchaseIds?: readonly number[] };
type RelatedScope = { orderIds: readonly number[]; purchaseId?: number; supplierId?: number; stockId?: number };
type PurchaseStatus = (typeof purchaseBusinessStatuses)[number];

export function purchaseOrderLinks(db: DatabaseSync, { orderIds, purchaseIds }: LinkScope = {}) {
  const orders = orderIds === undefined ? null : JSON.stringify(orderIds);
  const purchases = purchaseIds === undefined ? null : JSON.stringify(purchaseIds);
  return many(
    db, purchaseLink,
    `SELECT purchase_id,order_id FROM (${purchaseOrderLinkSql})
      WHERE (? IS NULL OR order_id IN (SELECT value FROM json_each(?)))
        AND (? IS NULL OR purchase_id IN (SELECT value FROM json_each(?)))
      ORDER BY purchase_id,order_id`,
    orders, orders, purchases, purchases,
  );
}

export function relatedPurchaseIds(db: DatabaseSync, { orderIds, purchaseId, supplierId, stockId }: RelatedScope): number[] {
  const orders = JSON.stringify(orderIds);
  return many(
    db, purchaseIdRow,
    `SELECT id FROM purchases WHERE id IN (
        SELECT id FROM purchases WHERE customer_order_id IN (SELECT value FROM json_each(?))
        UNION SELECT purchase_id FROM purchase_lines WHERE customer_order_id IN (SELECT value FROM json_each(?))
        UNION SELECT id FROM purchases WHERE supplier_id=?
        UNION SELECT purchase_id FROM purchase_lines WHERE stock_item_id=?
        UNION SELECT id FROM purchases WHERE id=?
      ) ORDER BY id`,
    orders, orders, supplierId ?? null, stockId ?? null, purchaseId ?? null,
  ).map((r) => r.id);
}

/**
 * 采购单上存的供应商名（下单、换供应商时写下的，供应商改名不回写）里有这段文字的采购单编号（含归档的）：
 * 数据管理按供应商改名前的名称找采购单。不分大小写照 JS 的转小写（基础装的 unicode_lower，全角字母也算）。
 */
export function purchaseIdsBySupplierName(db: DatabaseSync, text: string): number[] {
  const sql = 'SELECT id FROM purchases WHERE instr(unicode_lower(supplier_name),?)>0';
  return many(db, purchaseIdRow, sql, text.toLowerCase()).map((r) => r.id);
}

const toOrder: PurchaseStatus = '待订货',
  ordered: PurchaseStatus = '已订货',
  cancelled: PurchaseStatus = '已取消';
const periodPurchaseRow = purchaseIdRow.extend({ archived: z.number() });
/**
 * 经营概况要组装的采购单编号，归档编号只读一次：current 是没归档的、这段时间下单的和可能还没到齐的
 * （没取消、有明细按已到货缓存没到齐，和下面 openPurchaseIds 同一个圈法，组装后再按 pendingPurchase 核对还差多少），
 * archived 是这段时间下单、已归档的
 */
export function periodPurchaseIds(store: Store, range: DateRange) {
  const found = many(
    store.db, periodPurchaseRow,
    `SELECT id,(id IN (SELECT value FROM json_each(?1))) AS archived FROM purchases
      WHERE ((?2 IS NULL OR order_date>=?2) AND (?3 IS NULL OR order_date<=?3))
        OR (id NOT IN (SELECT value FROM json_each(?1)) AND status<>?4
          AND id IN (SELECT purchase_id FROM purchase_lines WHERE received_units<quantity_units))
      ORDER BY id`,
    JSON.stringify([...store.archivedIds('purchases')]), range.start ?? null, range.end ?? null, cancelled,
  );
  return { current: found.filter((r) => !r.archived).map((r) => r.id), archived: found.filter((r) => r.archived).map((r) => r.id) };
}
/**
 * 今日页要的采购单编号（不含已归档的）：待订货的，已订货、预计 date 或更早到、还没到齐的。
 * “还没到齐”按明细的已到货缓存（received_units，和订货单 open 同一个圈法）先圈，今日页再按完整视图核对剩余量。
 */
export function openPurchaseIds(store: Store, date: string): number[] {
  return many(
    store.db, purchaseIdRow,
    `SELECT id FROM purchases WHERE id NOT IN (SELECT value FROM json_each(?)) AND (status=?
        OR (status=? AND expected_date<=? AND id IN (SELECT purchase_id FROM purchase_lines WHERE received_units<quantity_units)))
      ORDER BY id`,
    JSON.stringify([...store.archivedIds('purchases')]), toOrder, ordered, date,
  ).map((r) => r.id);
}

export function countPurchases(store: Store, { status, includeArchived }: { status: PurchaseStatus; includeArchived: boolean }): number {
  return count(
    store.db, 'SELECT COUNT(*) FROM purchases WHERE status=? AND id NOT IN (SELECT value FROM json_each(?))',
    status, JSON.stringify(includeArchived ? [] : [...store.archivedIds('purchases')]),
  );
}

export function purchaseLineLinks(db: DatabaseSync, scope: { lineIds: readonly number[] } | { purchaseIds: readonly number[] }) {
  if ('lineIds' in scope)
    return scope.lineIds.length
      ? many(db, lineLink, 'SELECT id,stock_item_id,purchase_id,customer_order_id FROM purchase_lines WHERE id IN (SELECT value FROM json_each(?)) ORDER BY id', JSON.stringify(scope.lineIds))
      : [];
  return scope.purchaseIds.length
    ? many(db, lineLink, 'SELECT id,stock_item_id,purchase_id,customer_order_id FROM purchase_lines WHERE purchase_id IN (SELECT value FROM json_each(?)) ORDER BY id', JSON.stringify(scope.purchaseIds))
    : [];
}

export function purchaseLineDocuments(db: DatabaseSync, ids: readonly number[]) {
  if (!ids.length) return [];
  return many(
    db, rows.purchase_lines.pick({ id: true, purchase_id: true, quantity_units: true, document: true }),
    'SELECT id,purchase_id,quantity_units,document FROM purchase_lines WHERE id IN (SELECT value FROM json_each(?)) ORDER BY id',
    JSON.stringify(ids),
  );
}

export function purchaseLineReceived(db: DatabaseSync, purchaseIds?: readonly number[]) {
  const received = rows.purchase_lines.pick({ id: true, purchase_id: true, received_units: true });
  if (purchaseIds === undefined)
    return many(db, received, 'SELECT id,purchase_id,received_units FROM purchase_lines ORDER BY id');
  if (!purchaseIds.length) return [];
  return many(
    db, received,
    'SELECT id,purchase_id,received_units FROM purchase_lines WHERE purchase_id IN (SELECT value FROM json_each(?)) ORDER BY id',
    JSON.stringify(purchaseIds),
  );
}
