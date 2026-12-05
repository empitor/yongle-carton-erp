import { rows } from '../../schema/rows.js';
import { z } from 'zod';
import type { Store } from '../../../core/server/index.js';
import { many } from '../../../core/server/index.js';
import { salesReads } from '../../../sales/server/index.js';
import { operationsForFlow, purchaseBusinessStatuses, sumMoney } from '../../shared/index.js';
import type { PurchaseLineView, PurchaseRowView } from '../../shared/index.js';
import { quantityString } from '../../../core/shared/index.js';
import { arrivalLineStatus } from '../../shared/index.js';
import { fulfillmentSummary } from '../../../sales/shared/index.js';
import { readPurchaseLineDocument } from './ledger.js';
import { recordScopeJson, type RecordIds } from './record-scope.js';

/*
 * 读采购单本身：单头、明细、已到货和到货进度，不读单据流转的表（OperationsRepository 的 purchases 用）。
 * 单头、明细、关联订单的单号都按同一范围批量读，不逐张查。
 */

/**
 * 采购单和客户订单的对应：单头关联的订单，加上明细各自关联的订单。
 * 一张采购单可以给几张订单订料，按订单找采购都用这张表，不只看单头。
 * 结果两列：purchase_id、order_id。两边都是普通外键列，各有索引（明细那一列是只含非空值的部分索引）。
 */
export const purchaseOrderLinkSql =
  'SELECT id AS purchase_id,customer_order_id AS order_id FROM purchases WHERE customer_order_id IS NOT NULL' +
  ' UNION SELECT purchase_id,customer_order_id FROM purchase_lines WHERE customer_order_id IS NOT NULL';

/** 一行采购明细算在哪张订单上：这一行自己关联的订单，没有就跟单头走。 */
export function lineOrderId(
  purchase: { customerOrderId: number | null; lines: readonly { id: number; customerOrderId: number | null }[] } | null | undefined,
  lineId: number | null | undefined,
): number | null {
  if (!purchase) return null;
  const line = lineId ? purchase.lines.find((l) => l.id === lineId) : null;
  return line?.customerOrderId ?? purchase.customerOrderId ?? null;
}

const headRow = rows.purchases.extend({ status: z.enum(purchaseBusinessStatuses) });
type HeadRow = z.output<typeof headRow>;
type LineRow = z.output<typeof rows.purchase_lines>;
/** 编号和供应商都给时同时满足。 */
export function purchaseScope(ids: RecordIds, supplierIds: RecordIds) {
  return { ids: recordScopeJson(ids), suppliers: recordScopeJson(supplierIds) };
}
type PurchaseScope = ReturnType<typeof purchaseScope>;
const byPurchaseId = 'id IN (SELECT value FROM json_each(?))';
const bySupplierId = 'supplier_id IN (SELECT value FROM json_each(?))';
const newest = ' ORDER BY id DESC';
function scopedHeads(store: Store, { ids, suppliers }: PurchaseScope) {
  const db = store.db;
  if (ids === null)
    return suppliers === null
      ? many(db, headRow, 'SELECT * FROM purchases' + newest)
      : many(db, headRow, 'SELECT * FROM purchases WHERE ' + bySupplierId + newest, suppliers);
  return suppliers === null
    ? many(db, headRow, 'SELECT * FROM purchases WHERE ' + byPurchaseId + newest, ids)
    : many(db, headRow, `SELECT * FROM purchases WHERE ${byPurchaseId} AND ${bySupplierId}${newest}`, ids, suppliers);
}

/** 范围内的采购单单头（新的在前）；include 为 false 时去掉归档的。archived 是采购单全部的归档编号，组装时还要用 */
export function purchaseHeads(store: Store, scope: PurchaseScope, include: boolean) {
  const archived = store.archivedIds('purchases');
  const heads = scopedHeads(store, scope).filter((r) => include || !archived.has(r.id));
  return { heads, archived };
}

/**
 * 把单头组装成采购单：明细、关联订单的单号、到货进度和金额。
 * received 是每条明细的已到货（千分整数，单据流转按有效到货单现算的）；不给时取明细的缓存列 received_units
 * （单据流转按有效到货单、退货维护，见 modules/flow/server/rules/receipt-events.ts 的 syncReceivedUnits）。
 */
export function assemblePurchases(
  store: Store,
  read: { heads: HeadRow[]; scope: PurchaseScope; archived: ReadonlySet<number>; received?: ReadonlyMap<number, number> },
): PurchaseRowView[] {
  const lineRows = read.scope.ids === null && read.scope.suppliers === null
    ? many(store.db, rows.purchase_lines, 'SELECT * FROM purchase_lines ORDER BY id')
    : many(
      store.db, rows.purchase_lines,
      'SELECT * FROM purchase_lines WHERE purchase_id IN (SELECT value FROM json_each(?)) ORDER BY id',
      JSON.stringify(read.heads.map((h) => h.id)),
    );
  const orderIds = [
    ...read.heads.flatMap((h) => h.customer_order_id === null ? [] : [h.customer_order_id]),
    ...lineRows.flatMap((l) => l.customer_order_id === null ? [] : [l.customer_order_id]),
  ];
  const orderNumbers = salesReads.orderNumbers(store, [...new Set(orderIds)]);
  const linesByPurchase = new Map<number, PurchaseLineView[]>();
  for (const l of lineRows) {
    const line = lineView(l, read.received ? read.received.get(l.id) || 0 : l.received_units, orderNumbers);
    const group = linesByPurchase.get(l.purchase_id);
    if (group) group.push(line);
    else linesByPurchase.set(l.purchase_id, [line]);
  }
  return read.heads.map((h) => purchaseView(h, linesByPurchase.get(h.id) || [], orderNumbers, read.archived.has(h.id)));
}

/** 订单的单号，没有关联订单或查不到是空串 */
const orderNumberOf = (orderNumbers: ReadonlyMap<number, string>, orderId: number | null) =>
  (orderId === null ? undefined : orderNumbers.get(orderId)) || '';

/** 一行采购明细：库里的内容加上列里的库存品、关联订单（没有就是 null，跟单头走）、数量和已到货 */
function lineView(l: LineRow, receivedUnits: number, orderNumbers: ReadonlyMap<number, string>): PurchaseLineView {
  const document = readPurchaseLineDocument(l.document, l.id),
    quantity = quantityString(l.quantity_units),
    remainingUnits = Math.max(0, l.quantity_units - receivedUnits);
  return {
    ...document,
    id: l.id,
    stockItemId: l.stock_item_id,
    customerOrderId: l.customer_order_id,
    quantity,
    receivedQuantity: quantityString(receivedUnits),
    remainingQuantity: quantityString(remainingUnits),
    remainingUnits,
    arrivalStatus: arrivalLineStatus(l.quantity_units, receivedUnits),
    quantityUnits: l.quantity_units,
    receivedUnits,
    customerOrderNumber: orderNumberOf(orderNumbers, l.customer_order_id),
    amount:
      document.priceBasis === 'area' ? operationsForFlow.purchaseLineAmount({ ...document, quantity }) : operationsForFlow.lineMoney(quantity, document.unitPrice),
  };
}

/** 一张采购单：单头、明细，按明细的到货情况算到货进度和显示的状态 */
function purchaseView(h: HeadRow, lines: PurchaseLineView[], orderNumbers: ReadonlyMap<number, string>, archived: boolean): PurchaseRowView {
  const summary = fulfillmentSummary(
      lines.map((l) => l.arrivalStatus),
      '已到齐',
      '部分到货',
      '未到货',
    ),
    arrivalProgress = summary.progress === '已到齐' ? '全部到货' : summary.progress;
  // 这张采购给哪些订单订的料：单头关联的订单加上各行关联的订单
  const orderIds = [
    ...new Set(
      [h.customer_order_id, ...lines.map((l) => l.customerOrderId ?? h.customer_order_id)].filter(
        (n): n is number => n !== null && n > 0,
      ),
    ),
  ];
  return {
    id: h.id,
    number: h.number,
    supplierId: h.supplier_id,
    supplierName: h.supplier_name,
    customerOrderId: h.customer_order_id,
    orderDate: h.order_date,
    expectedDate: h.expected_date,
    baseStatus: h.status,
    notes: h.notes,
    version: h.version,
    createdAt: h.created_at,
    updatedAt: h.updated_at,
    lines,
    businessStatus: h.status,
    arrivalProgress,
    arrivalSummary: { ...summary, progress: arrivalProgress },
    status: h.status === '已取消' ? '已取消' : arrivalProgress === '未到货' ? h.status : arrivalProgress,
    customerOrderNumber: orderNumberOf(orderNumbers, h.customer_order_id),
    orderIds,
    customerOrders: orderIds.map((id) => ({ id, number: orderNumbers.get(id) || '#' + id })),
    totalAmount: sumMoney(lines.map((l) => l.amount)),
    archived,
  };
}
