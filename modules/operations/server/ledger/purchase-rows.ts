import { rows } from '../../schema/rows.js';
import { z } from 'zod';
import type { Store } from '../../../core/server/index.js';
import { many, one, storedData } from '../../../core/server/index.js';
import { salesForOperations } from '../../../sales/server/index.js';
import { operationsSharedForFlow, purchaseBusinessStatuses, sumMoney } from '../../shared/index.js';
import type { PurchaseRowView } from '../../shared/index.js';
import type { purchaseLineViewSchema } from '../../shared/operations-views.js';
import { quantityString } from '../../../core/shared/index.js';
import { arrivalLineStatus } from '../../shared/index.js';
import { readPurchaseLineDocument } from './ledger.js';
import { recordScopeJson, type RecordIds } from './record-scope.js';

/** 采购明细的视图（采购单视图里的一行） */
type PurchaseLineView = z.output<typeof purchaseLineViewSchema>;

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

/**
 * 范围内的采购单单头（新的在前）；include 为 false 时去掉归档的。archived 是读到的这些里归档了的，组装时还要用：
 * 按编号读的只按主键查这几张，不把全部归档采购单的编号读出来；整类、按供应商读的一次读全部归档编号。
 */
export function purchaseHeads(store: Store, scope: PurchaseScope, include: boolean) {
  const found = scopedHeads(store, scope);
  const archived = scope.ids === null
    ? store.archivedIds('purchases')
    : store.archivedAmong('purchases', found.map((r) => r.id));
  const heads = found.filter((r) => include || !archived.has(r.id));
  return { heads, archived };
}

/**
 * 把单头组装成采购单：明细、关联订单的单号、到货进度和金额。
 * received 是每条明细的已到货（千分整数，单据流转按有效到货单现算的）；不给时取明细的缓存列 received_units
 * （单据流转按有效到货单、退货维护，见 modules/flow/server/rules/receipt-events.ts 的 syncReceivedUnits）。
 * 有明细内容读不出来的采购单：在只给人看的列表、汇总里（core 的 storedData.skipUnreadable 包住的）整张不列、待记出错记录，
 * 别处（单张、写入和写入前的校验）照常报错。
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
  const orderNumbers = salesForOperations.orderNumbers(store, [...new Set(orderIds)]);
  const numbers = new Map(read.heads.map((h) => [h.id, h.number]));
  const linesByPurchase = new Map<number, PurchaseLineView[]>(),
    unreadable = new Set<number>();
  for (const l of lineRows) {
    // 整类读时明细是全部的，不列的（归档的）采购单的明细不用解析
    const number = numbers.get(l.purchase_id);
    if (number === undefined) continue;
    const document = storedData.readListed(store.db, listedLine(l, number), () => readPurchaseLineDocument(l.document, l.id));
    if (!document) {
      unreadable.add(l.purchase_id);
      continue;
    }
    const line = lineView(l, document, read.received ? read.received.get(l.id) || 0 : l.received_units, orderNumbers);
    const group = linesByPurchase.get(l.purchase_id);
    if (group) group.push(line);
    else linesByPurchase.set(l.purchase_id, [line]);
  }
  return read.heads
    .filter((h) => !unreadable.has(h.id))
    .map((h) => purchaseView(h, linesByPurchase.get(h.id) || [], orderNumbers, read.archived.has(h.id)));
}

/** 列表里一行采购明细的内容在 core 的 storedData 里的种类 */
const LISTED_LINE = 'purchase_lines.document';
const lineIdOf = (key: string) => Number(key.slice(LISTED_LINE.length + 1));
/**
 * 列表、汇总里的一行采购明细：内容读不出来时出错记录写明是哪张采购单的明细（storedData.readListed）。
 * 不写内部编号，出错记录的原因摘要里有
 */
const listedLine = (l: Pick<LineRow, 'id' | 'document'>, purchaseNumber: string) => ({
  kind: LISTED_LINE,
  id: String(l.id),
  content: l.document,
  problem: storedData.listedProblem(`采购单 ${purchaseNumber} 的一行明细的内容`),
});
const lineDocumentRow = rows.purchase_lines.pick({ id: true, document: true });
const purchaseIdRow = rows.purchase_lines.pick({ purchase_id: true });
/**
 * 列表里已经跳过（有明细内容读不出来）、内容还是原样的采购单编号：采购单列表不列它们，总数也不算；
 * 这一页又碰上新的由列表整页重查（core 的 storedData.readablePage，operations 的 router.ts）
 */
export function skippedPurchaseIds(store: Store) {
  const lineIds = storedData.skippedKeys(store.db, [LISTED_LINE], (keys) =>
    many(store.db, lineDocumentRow, 'SELECT id,document FROM purchase_lines WHERE id IN (SELECT value FROM json_each(?))', JSON.stringify(keys.map(lineIdOf)))
      .map((l) => ({ kind: LISTED_LINE, id: String(l.id), content: l.document })),
  ).map(lineIdOf);
  if (!lineIds.length) return [];
  return many(
    store.db, purchaseIdRow,
    'SELECT DISTINCT purchase_id FROM purchase_lines WHERE id IN (SELECT value FROM json_each(?)) ORDER BY purchase_id', JSON.stringify(lineIds),
  ).map((r) => r.purchase_id);
}

const listHead = headRow.pick({
  id: true, number: true, supplier_id: true, supplier_name: true, notes: true, order_date: true, expected_date: true, status: true,
});
const listHeadSql = 'SELECT id,number,supplier_id,supplier_name,notes,order_date,expected_date,status FROM purchases' + newest;
const listLine = rows.purchase_lines.pick({ purchase_id: true, quantity_units: true, received_units: true });
const listLineSql = 'SELECT purchase_id,quantity_units,received_units FROM purchase_lines ORDER BY id';
/** 明细内容里关键字要搜的文字，没写是 null；SQL 里取出来先不收窄，逐行按 lineTexts 核对（textsOf） */
const lineText = z.string().nullable();
const lineTexts = z.object({ name: lineText, specification: lineText, material: lineText, flute: lineText });
/** json_extract 取出的值：文字、数或没有（写坏了的也只是这几样） */
const extracted = z.union([z.string(), z.number()]).nullable();
const textLine = listLine.extend({
  id: rows.purchase_lines.shape.id, name: extracted, specification: extracted, material: extracted, flute: extracted,
});
const textLineSql =
  'SELECT id,purchase_id,quantity_units,received_units,' +
  "json_extract(document,'$.name') AS name,json_extract(document,'$.specification') AS specification," +
  "json_extract(document,'$.material') AS material,json_extract(document,'$.flute') AS flute FROM purchase_lines ORDER BY id";
/** 和读明细内容时一样：没写是空串，去掉首尾空白 */
const textOf = (v: string | null) => (v ?? '').trim();
/** 轻量行的一行明细：订购、已到货（千分整数）；搜关键字时才带名称、规格、材质、楞型 */
type ListLine = {
  quantityUnits: number;
  receivedUnits: number;
  name?: string;
  specification?: string;
  material?: string;
  flute?: string;
};
/**
 * 一行明细要搜的文字。SQL 里取出来的不是文字就是内容坏了：取这一行的整份内容按整张组装那样读一次（同一条记录，出错记录只记一次），
 * 列表里跳过（返回 null，那张采购单不列），别处照常报错
 */
function textsOf(store: Store, l: z.output<typeof textLine>, purchaseNumber: string) {
  const texts = lineTexts.safeParse(l);
  if (texts.success) return texts.data;
  const stored = one(store.db, rows.purchase_lines.pick({ document: true }), 'SELECT document FROM purchase_lines WHERE id=?', l.id);
  if (!stored) throw new Error('采购明细 ' + l.id + ' 刚列出来就读不到了');
  const document = storedData.readListed(store.db, listedLine({ id: l.id, document: stored.document }, purchaseNumber), () =>
    readPurchaseLineDocument(stored.document, l.id),
  );
  if (document === null) return null;
  // 整份内容读得出来、取出来的却不是文字：SQL 取的和内容的结构对不上，是程序错
  throw new Error('采购明细 ' + l.id + ' 要搜的文字和内容的结构对不上');
}

/**
 * 每张采购单的明细（按明细编号排）：只读数量两列，withText 时另取文字（numbers 是要列的采购单的单号，别的不取文字）。
 * unreadable 是要搜的文字读不出来、不列的采购单
 */
function listLines(store: Store, withText: boolean, numbers: ReadonlyMap<number, string>) {
  const byPurchase = new Map<number, ListLine[]>(),
    unreadable = new Set<number>();
  const push = (purchaseId: number, line: ListLine) => {
    const group = byPurchase.get(purchaseId);
    if (group) group.push(line);
    else byPurchase.set(purchaseId, [line]);
  };
  if (withText)
    for (const l of many(store.db, textLine, textLineSql)) {
      const number = numbers.get(l.purchase_id),
        texts = number === undefined ? null : textsOf(store, l, number);
      if (!texts) {
        if (number !== undefined) unreadable.add(l.purchase_id);
        continue;
      }
      push(l.purchase_id, {
        quantityUnits: l.quantity_units,
        receivedUnits: l.received_units,
        name: textOf(texts.name),
        specification: textOf(texts.specification),
        material: textOf(texts.material),
        flute: textOf(texts.flute),
      });
    }
  else
    for (const l of many(store.db, listLine, listLineSql))
      push(l.purchase_id, { quantityUnits: l.quantity_units, receivedUnits: l.received_units });
  return { byPurchase, unreadable };
}

/**
 * 采购单列表的轻量行：筛选、排序、统计和供应商下拉只看这些，不解析明细内容、不读单据流转。
 * 已到货取明细的缓存列 received_units（基本视图的口径；单据流转按有效到货单维护，和整张组装时现算的一致）。
 * withText 时带上明细的名称、规格、材质、楞型（关键字要搜）。新的在前；include 为 false 时去掉归档的。
 * 要搜的文字读不出来的采购单：列表里（core 的 storedData.skipUnreadable 包住的）不列、待记出错记录，别处照常报错；
 * 已知有明细读不出来的（skippedPurchaseIds）也不列，总数不算它们。
 * 列表切出一页以后，只把这一页的编号交给 StockViews.purchases 整张组装（组装只在上面的 assemblePurchases）。
 */
export function purchaseListRows(store: Store, include: boolean, withText: boolean) {
  const archived = store.archivedIds('purchases'),
    skipped = new Set(skippedPurchaseIds(store)),
    heads = many(store.db, listHead, listHeadSql).filter((h) => (include || !archived.has(h.id)) && !skipped.has(h.id)),
    listed = listLines(store, withText, new Map(heads.map((h) => [h.id, h.number])));
  return heads.filter((h) => !listed.unreadable.has(h.id)).map((h) => {
    const lines = listed.byPurchase.get(h.id) || [],
      arrival = arrivalOf(h.status, lines.map((l) => arrivalLineStatus(l.quantityUnits, l.receivedUnits)));
    return {
      id: h.id,
      number: h.number,
      supplierId: h.supplier_id,
      supplierName: h.supplier_name,
      notes: h.notes,
      orderDate: h.order_date,
      expectedDate: h.expected_date,
      businessStatus: h.status,
      arrivalProgress: arrival.arrivalProgress,
      status: arrival.status,
      archived: archived.has(h.id),
      lines,
    };
  });
}

/** 订单的单号，没有关联订单或查不到是空串 */
const orderNumberOf = (orderNumbers: ReadonlyMap<number, string>, orderId: number | null) =>
  (orderId === null ? undefined : orderNumbers.get(orderId)) || '';

/** 一行采购明细：库里的内容（document，读好的）加上列里的库存品、关联订单（没有就是 null，跟单头走）、数量和已到货 */
function lineView(
  l: LineRow,
  document: ReturnType<typeof readPurchaseLineDocument>,
  receivedUnits: number,
  orderNumbers: ReadonlyMap<number, string>,
): PurchaseLineView {
  const quantity = quantityString(l.quantity_units),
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
      document.priceBasis === 'area' ? operationsSharedForFlow.purchaseLineAmount({ ...document, quantity }) : operationsSharedForFlow.lineMoney(quantity, document.unitPrice),
  };
}

/** 到货进度和显示的状态：按各行的到货情况算（整张组装和列表的轻量行同一份） */
function arrivalOf(
  status: HeadRow['status'],
  lineStatuses: PurchaseLineView['arrivalStatus'][],
): Pick<PurchaseRowView, 'arrivalProgress' | 'arrivalSummary' | 'status'> {
  const summary = salesForOperations.fulfillmentSummary(lineStatuses, '已到齐', '部分到货', '未到货'),
    arrivalProgress = summary.progress === '已到齐' ? '全部到货' : summary.progress;
  return {
    arrivalProgress,
    arrivalSummary: { ...summary, progress: arrivalProgress },
    status: status === '已取消' ? '已取消' : arrivalProgress === '未到货' ? status : arrivalProgress,
  };
}

/** 一张采购单：单头、明细，按明细的到货情况算到货进度和显示的状态 */
function purchaseView(h: HeadRow, lines: PurchaseLineView[], orderNumbers: ReadonlyMap<number, string>, archived: boolean): PurchaseRowView {
  const arrival = arrivalOf(h.status, lines.map((l) => l.arrivalStatus));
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
    arrivalProgress: arrival.arrivalProgress,
    arrivalSummary: arrival.arrivalSummary,
    status: arrival.status,
    customerOrderNumber: orderNumberOf(orderNumbers, h.customer_order_id),
    orderIds,
    customerOrders: orderIds.map((id) => ({ id, number: orderNumbers.get(id) || '#' + id })),
    totalAmount: sumMoney(lines.map((l) => l.amount)),
    archived,
  };
}
