import { rows } from '../../schema/rows.js';
import type { DatabaseSync } from 'node:sqlite';
import { z } from 'zod';
import { flowEntity, flowKinds, flowStatus, type FlowKind } from '../../shared/index.js';
import { arrivalLineValue, deliveryLineValue } from './document-value.js';
import { CENTS_PER_YUAN, roundedQuotient } from '../../../core/shared/index.js';
import { count, many, storedData, type Store } from '../../../core/server/index.js';
import { listedRecord, storedContent } from './read.js';
import type { FlowStatus } from '../sockets/flow-for-finance-facts.js';
import type { DateRange, RelatedScope } from '../sockets/flow-for-overview.js';

/** 几行精确金额（非负的元）合计后四舍五入到分 */
function exactSumCents(exacts: string[]) {
  const parts = exacts.map((value) => {
    const match = /^(\d+)(?:\.(\d+))?$/.exec(value);
    if (!match) throw new Error('金额格式无效：' + value);
    return { whole: match[1], fraction: match[2] ?? '' };
  });
  const scale = Math.max(0, ...parts.map((p) => p.fraction.length));
  const sum = parts.reduce((n, p) => n + BigInt(p.whole + p.fraction.padEnd(scale, '0')), 0n);
  const unit = 10n ** BigInt(scale);
  return Number(roundedQuotient(sum * CENTS_PER_YUAN, unit));
}

/**
 * 一张送货单或到货单的理论金额（分，按单据上的单价、不另加税）：逐行按 modules/flow/server/documents/document-value.ts 精确算，
 * 整张合计后四舍五入到分；有一行算不出来，整张就算不出来
 */
function documentValueCents(
  kind: 'delivery' | 'arrival',
  lines: readonly (Parameters<typeof deliveryLineValue>[0] & Parameters<typeof arrivalLineValue>[0])[],
): { cents: number } | { lacking: 'quantity' | 'price' } {
  if (!lines.length) return { lacking: 'quantity' };
  const exacts: string[] = [];
  for (const line of lines) {
    const value = kind === 'delivery' ? deliveryLineValue(line) : arrivalLineValue(line);
    if ('lacking' in value) return { lacking: value.lacking };
    exacts.push(value.exact);
  }
  return { cents: exactSumCents(exacts) };
}

const document = rows.flow_documents;
const documentHead = document.pick({ version: true, date: true }).extend({
  id: z.string(),
  kind: z.enum(flowKinds),
  status: z.enum(flowStatus),
});
const documentText = documentHead.extend({
  number: document.shape.number, at: document.shape.updated_at, text: document.shape.document,
});
const matchedHead = documentHead.extend({ requestedId: z.string() });
const headColumns = 'f.kind,cast(f.id AS TEXT) AS id,f.version,f.status,f.date';

const headOrder = 'ORDER BY f.kind,f.status,f.date,f.id';

/** 这几种、这几个状态的单据表头；给了 ids 只看这几张（按编号找，先后和不给时一样） */
export function documentHeads(
  db: DatabaseSync, kinds: readonly FlowKind[], statuses: readonly FlowStatus[], ids?: readonly string[],
) {
  if (!kinds.length || !statuses.length || ids?.length === 0) return [];
  const filter = 'f.kind IN (SELECT value FROM json_each(?)) AND f.status IN (SELECT value FROM json_each(?))';
  if (ids)
    return many(
      db, documentHead,
      `SELECT ${headColumns} FROM flow_documents f
        WHERE f.id IN (SELECT cast(value AS INTEGER) FROM json_each(?)) AND ${filter} ${headOrder}`,
      JSON.stringify(ids), JSON.stringify(kinds), JSON.stringify(statuses),
    );
  return many(
    db, documentHead,
    `SELECT ${headColumns} FROM flow_documents f WHERE ${filter} ${headOrder}`,
    JSON.stringify(kinds), JSON.stringify(statuses),
  );
}

export function documentTexts(
  db: DatabaseSync,
  refs: readonly { kind: FlowKind; id: string }[],
  statuses: readonly FlowStatus[],
) {
  if (!refs.length || !statuses.length) return [];
  // CROSS JOIN 先走请求编号再按主键找单据，保留 SQLite 的整数转换。
  return many(
    db, documentText,
    `SELECT ${headColumns},f.number,f.updated_at AS at,f.document AS text
      FROM json_each(?) j CROSS JOIN flow_documents f
        ON f.id=cast(j.value->>'$.id' AS INTEGER) AND f.kind=j.value->>'$.kind'
      WHERE f.status IN (SELECT value FROM json_each(?)) ORDER BY j.key`,
    JSON.stringify(refs), JSON.stringify(statuses),
  );
}

/** requestedId 保留流水里的原文，id 是单据的正式编号。不同原文可以命中同一张单据。 */
export function documentsByIds(db: DatabaseSync, ids: readonly string[]) {
  if (!ids.length) return [];
  return many(
    db, matchedHead,
    `SELECT ${headColumns},j.value AS requestedId FROM json_each(?) j
      CROSS JOIN flow_documents f ON f.id=cast(j.value AS INTEGER) ORDER BY j.key`,
    JSON.stringify(ids),
  );
}

const replacedLink = z.object({ id: z.string(), replacedBy: z.string().nullable() });
const linkColumns = 'cast(f.id AS TEXT) AS id,cast(f.replaced_by AS TEXT) AS replacedBy';
const arrival: FlowKind = 'arrival';

export function reversedArrivalLinks(db: DatabaseSync, scope?: { ids: readonly string[] }) {
  if (scope) {
    if (!scope.ids.length) return [];
    return many(
      db, replacedLink,
      `WITH wanted(id) AS (SELECT cast(value AS INTEGER) FROM json_each(?)),
        matched(id) AS (
          SELECT id FROM wanted
          UNION SELECT f.id FROM wanted w CROSS JOIN flow_documents f ON f.replaced_by=w.id
        )
        SELECT ${linkColumns} FROM matched m CROSS JOIN flow_documents f ON f.id=m.id
        WHERE f.kind=? AND f.status=? ORDER BY f.date,f.id`,
      JSON.stringify(scope.ids), arrival, flowStatus.reversed,
    );
  }
  return many(
    db, replacedLink,
    `SELECT ${linkColumns} FROM flow_documents f WHERE f.kind=? AND f.status=? ORDER BY f.date,f.id`,
    arrival, flowStatus.reversed,
  );
}

type ValueKind = 'arrival' | 'delivery';
const valueRow = document.pick({ id: true, number: true, document: true });
const documentIdRow = rows.flow_refs.pick({ document_id: true });

/**
 * 有效单据按业务日期计，归档照算；缺价等原因仍返回这张单及不能算金额的结果。
 * 内容读不出来的：经营概况（core 的 storedData.skipUnreadable 包住的）不算这张、待记出错记录，别处照常报错。
 */
export function confirmedFacts(store: Store, kind: ValueKind, range: DateRange) {
  const start = range.start || null, end = range.end || null;
  return many(
    store.db, valueRow,
    `SELECT id,number,document FROM flow_documents WHERE kind=? AND status=?
      AND (? IS NULL OR date>=?) AND (? IS NULL OR date<=?)`,
    kind, flowStatus.confirmed, start, start, end, end,
  ).flatMap((r) => {
    const row = storedData.readListed(store.db, listedRecord({ ...r, kind }), () => storedContent(kind, r));
    return row ? [{ id: r.id, number: r.number, value: documentValueCents(kind, row.lines) }] : [];
  });
}

export function countConfirmed(store: Store, kind: FlowKind, date: string, includeArchived: boolean): number {
  return count(
    store.db, 'SELECT COUNT(*) FROM flow_documents WHERE kind=? AND status=? AND date=? AND id NOT IN (SELECT value FROM json_each(?))',
    kind, flowStatus.confirmed, date, JSON.stringify(includeArchived ? [] : [...store.archivedIds(flowEntity(kind))]),
  );
}

export function parentLinks(store: Store, documentId: number) {
  return many(store.db, rows.flow_refs, 'SELECT * FROM flow_refs WHERE document_id=?', documentId);
}

/** 上游记录直接引用的单据，再向下找挂在这些单据上的完工等登记。 */
export function relatedDocumentIds(store: Store, { orderIds, purchaseIds, record }: RelatedScope): Set<number> {
  const id = record?.id ?? null;
  const direct = many(
    store.db, documentIdRow,
    `SELECT document_id FROM flow_refs WHERE order_id IN (SELECT value FROM json_each(?))
      UNION SELECT document_id FROM flow_refs WHERE purchase_id IN (SELECT value FROM json_each(?))
      UNION SELECT document_id FROM flow_refs WHERE ?='customers' AND customer_id=?
      UNION SELECT document_id FROM flow_refs WHERE ?='products' AND product_id=?
      UNION SELECT document_id FROM flow_refs WHERE ?='orders' AND order_id=?
      UNION SELECT document_id FROM flow_refs WHERE ?='suppliers' AND supplier_id=?
      UNION SELECT document_id FROM flow_refs WHERE ?='purchases' AND purchase_id=?
      UNION SELECT document_id FROM flow_refs WHERE ?='stock_items' AND stock_id=?
      UNION SELECT document_id FROM flow_refs WHERE ?='task' AND task_id=?`,
    JSON.stringify(orderIds), JSON.stringify(purchaseIds),
    record?.module ?? null, id, record?.module ?? null, id, record?.module ?? null, id, record?.module ?? null, id,
    record?.module ?? null, id, record?.module ?? null, id, record?.module ?? null, id,
  );
  const ids = new Set(direct.map((r) => r.document_id));
  if (!ids.size) return ids;
  for (const row of many(
    store.db, documentIdRow, 'SELECT DISTINCT document_id FROM flow_refs WHERE task_id IN (SELECT value FROM json_each(?))',
    JSON.stringify([...ids]),
  )) ids.add(row.document_id);
  return ids;
}
