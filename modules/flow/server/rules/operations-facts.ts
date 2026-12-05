import { rows } from '../../schema/rows.js';
import { z } from 'zod';
import type { Store } from '../../../core/server/index.js';
import { flowEntity, flowStatus, type ReceiptEvent } from '../../shared/index.js';
import { sumMoney, type PurchaseRowView, type PurchaseView } from '../../../operations/shared/index.js';
import { exists, many } from '../../../core/server/index.js';
import { storedContent } from '../documents/read.js';
import { quantityText, quantityUnits } from '../../../core/shared/index.js';
import { effectiveReceiptUnits, receiptEvents, subtractReturnedUnits } from './receipt-events.js';

/*
 * 采购单、库存品、订货单、流水上属于单据的事实：按到货单现算的已到货和到货记录、已安排、被单据引用、
 * 订货单登记过的到货单、流水来源单据的单号。经 operations-hooks.ts 登记给采购库存的视图和保存入口。
 */

/** 采购单的一条到货记录：到货事件加上原件、原因、是否撤销，挂在这张采购单上的行和整张的行、金额 */
function receiptOf(purchaseId: number, { document, lines, ...e }: ReceiptEvent) {
  return {
    ...e,
    reversal: e.reversal ?? null,
    sourceId: document.sourceId || null,
    reason: document.correctionReason || e.reversal?.reason || '',
    reversed: e.status === 'reversed',
    items: lines.filter((l) => l.purchaseId === purchaseId),
    correctionLines: lines,
    amount: sumMoney(lines.map((l) => l.amount)),
  };
}

/**
 * 采购单上和到货单有关的部分：已到货（按有效到货单现算，扣掉没撤销的退货）、到货记录（receipts）、
 * 有效到货金额（receivedAmount，按到货单上的单价算）。
 * 采购单本身（单头、明细、到货进度）由采购库存的 purchases 组装；这里按同一批采购单一次读齐相关到货单，不逐张查。
 * 返回的 receivedUnits 交给采购库存组装，apply 把到货单信息补进它组装好的采购单。
 */
export function purchaseArrivals(store: Store, purchaseIds: number[]) {
  const events = receiptEvents(store, purchaseIds),
    receivedUnits = subtractReturnedUnits(store, effectiveReceiptUnits(events), events);
  // 按明细和采购单预先分组，避免“每条明细×全部到货事件”的重复扫描。
  const amountsByLine = new Map<number, (string | null)[]>(),
    eventsByPurchase = new Map<number, ReceiptEvent[]>();
  const push = <K, V>(map: Map<K, V[]>, key: K, value: V) => {
    const group = map.get(key);
    if (group) group.push(value);
    else map.set(key, [value]);
  };
  for (const e of events) {
    const ids = new Set<number>();
    for (const line of e.lines) if (line.purchaseId) ids.add(line.purchaseId);
    for (const id of ids) push(eventsByPurchase, id, e);
    if (!e.effective) continue;
    for (const line of e.lines) if (line.lineId) push(amountsByLine, line.lineId, line.amount);
  }
  const apply = (purchases: PurchaseRowView[]): PurchaseView[] =>
    purchases.map((p) => {
      const lines = p.lines.map((l) => ({ ...l, receivedAmount: sumMoney(amountsByLine.get(l.id) || []) }));
      return {
        ...p,
        lines,
        receivedAmount: sumMoney(lines.map((l) => l.receivedAmount)),
        receipts: [...(eventsByPurchase.get(p.id) || [])].reverse().map((e) => receiptOf(p.id, e)),
      };
    });
  return { receivedUnits, apply };
}

/** 送货单每行、完工单每种领料：库存品和用掉的数（送货是数量，完工是领用和退回），在 SQL 里取，不解析整张单据 */
const reservedLine = z.object({
  docId: z.number().int().positive(),
  kind: z.enum(['delivery', 'production']),
  stockId: z.number().int().positive(),
  used: quantityText,
  back: quantityText,
});

/**
 * 已安排：待送货的送货单、待入库的完工单（没归档的）将要用掉、但还没核对出库的数量，按库存品。
 * ids 给了只读用到这些库存品的单据。库存列表每次都要算，只做合计：每行取两三个数，不解析整张单据。
 * 归档只查读到的这几张（archivedAmong），不把全部归档单据的编号读出来。
 */
export function reservedUnits(store: Store, ids?: readonly number[]) {
  if (ids?.length === 0) return new Map<number, number>();
  const stockIds = ids === undefined ? null : JSON.stringify(ids);
  const found = many(
    store.db,
    reservedLine,
    `WITH pending AS (
      SELECT id,kind,document FROM flow_documents
      WHERE status=? AND kind IN ('delivery','production')
        AND (? IS NULL OR EXISTS(SELECT 1 FROM json_each(document,'$.lines') l
          WHERE json_extract(l.value,'$.stockId') IN (SELECT value FROM json_each(?)))
        OR EXISTS(SELECT 1 FROM json_each(document,'$.materials') m
          WHERE json_extract(m.value,'$.stockId') IN (SELECT value FROM json_each(?))))
    )
    SELECT pending.id AS docId,pending.kind,json_extract(l.value,'$.stockId') AS stockId,
      json_extract(l.value,'$.quantity') AS used,'0' AS back
    FROM pending, json_each(pending.document,'$.lines') l WHERE pending.kind='delivery'
    UNION ALL
    SELECT pending.id,pending.kind,json_extract(m.value,'$.stockId'),
      json_extract(m.value,'$.issued'),json_extract(m.value,'$.returned')
    FROM pending, json_each(pending.document,'$.materials') m WHERE pending.kind='production'`,
    flowStatus.draft,
    stockIds,
    stockIds,
    stockIds,
  );
  const archivedOf = (kind: 'delivery' | 'production') =>
    store.archivedAmong(flowEntity(kind), [...new Set(found.filter((l) => l.kind === kind).map((l) => l.docId))]);
  const archived = { delivery: archivedOf('delivery'), production: archivedOf('production') };
  const units = new Map<number, number>();
  for (const l of found.filter((l) => !archived[l.kind].has(l.docId)))
    units.set(l.stockId, (units.get(l.stockId) || 0) + quantityUnits(l.used) - quantityUnits(l.back));
  return units;
}

/** 这张采购单有没有被单据关联（到货单的明细挂在它上面） */
export const purchaseReferenced = (store: Store, purchaseId: number) =>
  exists(store.db, 'SELECT 1 FROM flow_refs WHERE purchase_id=? LIMIT 1', purchaseId);

/** 按这份订货单登记过的到货单（订货单详情列出来） */
export const batchArrivals = (store: Store, batchId: number) =>
  many(store.db, rows.flow_documents.pick({ id: true, number: true, date: true, status: true, document: true }), 'SELECT id,number,date,status,document FROM flow_documents WHERE order_batch_id=? ORDER BY date,id', batchId)
    .map((a) => ({ id: a.id, number: a.number, date: a.date, status: a.status, reference: storedContent('arrival', a).reference || '' }));

/** 这份订货单有没有登记过到货（有的话订货单空了也留着） */
export const batchHasArrivals = (store: Store, batchId: number) =>
  exists(store.db, 'SELECT 1 FROM flow_documents WHERE order_batch_id=? LIMIT 1', batchId);

/** 流水来源单据的种类（flow_documents.kind）和单号，按单据编号（文字）取 */
export const documentNumbers = (store: Store, ids: number[]) =>
  new Map(
    many(store.db, rows.flow_documents.pick({ id: true, kind: true, number: true }), 'SELECT id,kind,number FROM flow_documents WHERE id IN (SELECT value FROM json_each(?))', JSON.stringify(ids))
      .map((f) => [String(f.id), { kind: f.kind, number: f.number }]),
  );

/** 被引用的库存品（按 IN 圈出来的不会是空） */
const stockRef = z.object({ stock_id: z.number() });
/** 这几个库存品里被单据引用过的 */
export const referencedStock = (store: Store, stockIds: readonly number[]) =>
  new Set(
    many(store.db, stockRef, 'SELECT DISTINCT stock_id FROM flow_refs WHERE stock_id IN (SELECT value FROM json_each(?))', JSON.stringify(stockIds))
      .map((r) => r.stock_id),
  );
