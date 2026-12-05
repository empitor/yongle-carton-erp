import { rows } from '../../schema/rows.js';
import type { DatabaseSync } from 'node:sqlite';
import { z } from 'zod';
import { movementSource, movementSourceKinds, stockKind } from '../../shared/index.js';
import { count, many } from '../../../core/server/index.js';

type MovementOrigin = (typeof movementSourceKinds)[number];
type MovementSign = 'in' | 'out';
export type Cutoff = { ranAt: string; maxRowid: number };
export type SourceExclusion = { kinds: readonly MovementOrigin[]; ids: readonly string[] };
type MovementExclusion = { origin: MovementOrigin; sign?: MovementSign; stockKind?: (typeof stockKind.values)[number] };
type MovementQuery = ({ dateRange: { from: string; to: string }; before?: never } | { before: string; dateRange?: never }) & {
  after?: Cutoff;
  cutoff?: Cutoff;
  extraIds?: readonly string[];
  excludeSources?: SourceExclusion;
  exclude?: readonly MovementExclusion[];
};

const recordedBy = '(m.created_at<=? AND m.rowid<=?)';
export const throughRecording = '(? IS NULL OR ' + recordedBy + ')';
export function recordingArgs(mark?: Cutoff) {
  return mark ? [mark.ranAt, mark.ranAt, mark.maxRowid] : [null, null, null];
}

export const excludingSources = `NOT (m.source_kind IN (SELECT value FROM json_each(?))
  AND coalesce(m.source_id IN (SELECT value FROM json_each(?)),0))`;
export function sourceExclusionArgs(exclusion?: SourceExclusion) {
  return [JSON.stringify(exclusion?.kinds ?? []), JSON.stringify(exclusion?.ids ?? [])];
}

const movement = rows.stock_movements;
const item = rows.stock_items;
const movementRow = movement.pick({
  id: true, item_id: true, delta_units: true, source_kind: true, source_id: true,
  date: true, customer_order_id: true, notes: true,
}).extend({
  stock_name: item.shape.name, kind: z.enum(stockKind.values), unit: item.shape.unit, product_id: item.shape.product_id,
});
type MovementRow = z.output<typeof movementRow>;
const movementColumns = `m.id,m.item_id,m.delta_units,m.source_kind,m.source_id,m.date,m.customer_order_id,m.notes,
  s.name AS stock_name,s.kind,s.unit,s.product_id`;

const movementFilters = `(? IS NULL OR NOT ${recordedBy})
  AND ${throughRecording} AND ${excludingSources}
  AND NOT EXISTS (
    SELECT 1 FROM json_each(?) e WHERE m.source_kind=e.value->>'$.origin'
    AND CASE e.value->>'$.sign' WHEN 'in' THEN m.delta_units>0 WHEN 'out' THEN m.delta_units<0 ELSE 1 END
    AND ((e.value->>'$.stockKind') IS NULL OR s.kind=e.value->>'$.stockKind')
  )`;

/** 登记下界排除时间和行号都已存在的流水，上界则只收两者都符合的流水；日期段和早于分开写，确保走日期索引。 */
export function movements(db: DatabaseSync, q: MovementQuery): MovementRow[] {
  const filterArgs = [
    ...recordingArgs(q.after), ...recordingArgs(q.cutoff),
    ...sourceExclusionArgs(q.excludeSources), JSON.stringify(q.exclude ?? []),
  ];
  const hasExtra = !!q.extraIds?.length;
  if (!hasExtra) {
    if (q.dateRange) {
      return many(
        db, movementRow,
        `SELECT ${movementColumns} FROM stock_movements m JOIN stock_items s ON s.id=m.item_id
          WHERE m.date BETWEEN ? AND ? AND ${movementFilters} ORDER BY m.date,m.rowid`,
        q.dateRange.from, q.dateRange.to, ...filterArgs,
      );
    }
    return many(
      db, movementRow,
      `SELECT ${movementColumns} FROM stock_movements m JOIN stock_items s ON s.id=m.item_id
        WHERE m.date<? AND ${movementFilters} ORDER BY m.date,m.rowid`,
      q.before, ...filterArgs,
    );
  }
  const extraJson = JSON.stringify(q.extraIds);
  if (q.dateRange) {
    return many(
      db, movementRow,
      `SELECT ${movementColumns} FROM (
          SELECT m.rowid AS rid FROM stock_movements m WHERE m.date BETWEEN ? AND ?
          UNION
          SELECT m.rowid AS rid FROM stock_movements m WHERE m.id IN (SELECT value FROM json_each(?))
        ) c JOIN stock_movements m ON m.rowid=c.rid JOIN stock_items s ON s.id=m.item_id
        WHERE ${movementFilters} ORDER BY m.date,m.rowid`,
      q.dateRange.from, q.dateRange.to, extraJson, ...filterArgs,
    );
  }
  return many(
    db, movementRow,
    `SELECT ${movementColumns} FROM (
        SELECT m.rowid AS rid FROM stock_movements m WHERE m.date<?
        UNION
        SELECT m.rowid AS rid FROM stock_movements m WHERE m.id IN (SELECT value FROM json_each(?))
      ) c JOIN stock_movements m ON m.rowid=c.rid JOIN stock_items s ON s.id=m.item_id
      WHERE ${movementFilters} ORDER BY m.date,m.rowid`,
    q.before, extraJson, ...filterArgs,
  );
}

type OriginalMovementKey = { sourceId: string; itemId: number; origin: MovementOrigin; sign: MovementSign };
const keyedMovement = movementRow.extend({ i: z.number() });

export function originalMovements(db: DatabaseSync, keys: readonly OriginalMovementKey[]): MovementRow[][] {
  if (!keys.length) return [];
  const found = many(
    db, keyedMovement,
    `SELECT j.key AS i,${movementColumns} FROM json_each(?) j
      JOIN stock_movements m ON m.source_kind=j.value->>'$.origin' AND m.source_id=j.value->>'$.sourceId'
        AND m.item_id=j.value->>'$.itemId'
        AND CASE j.value->>'$.sign' WHEN 'in' THEN m.delta_units>0 WHEN 'out' THEN m.delta_units<0 END
      JOIN stock_items s ON s.id=m.item_id
      ORDER BY j.key,CASE WHEN m.source_kind=? AND (j.value->>'$.sign')='in' THEN '' ELSE m.date END,m.rowid`,
    JSON.stringify(keys), movementSource.production,
  );
  // 同一个键可以查多次，找不到流水的那一项仍占原位置。
  const results = keys.map((): MovementRow[] => []);
  for (const { i, ...row } of found) results[i].push(row);
  return results;
}

const reversal = z.object({ sourceId: z.string(), itemId: movement.shape.item_id });

export function reversalsThrough(db: DatabaseSync, q: { stockIds: readonly number[]; end: string; cutoff?: Cutoff }) {
  if (!q.stockIds.length) return [];
  return many(
    db, reversal,
    `SELECT DISTINCT m.source_id AS sourceId,m.item_id AS itemId FROM stock_movements m
      WHERE m.source_kind=? AND m.source_id IS NOT NULL AND m.date<=?
      AND m.item_id IN (SELECT value FROM json_each(?))
      AND ${throughRecording}`,
    movementSource.reversal, q.end, JSON.stringify(q.stockIds), ...recordingArgs(q.cutoff),
  );
}

const movementId = movement.pick({ id: true });
const reversalDate = z.object({ sourceId: z.string(), date: movement.shape.date });

export function latestReversalDates(db: DatabaseSync, sourceIds: readonly string[]): Map<string, string> {
  if (!sourceIds.length) return new Map();
  const found = many(
    db, reversalDate,
    `SELECT source_id AS sourceId,max(date) AS date FROM stock_movements
      WHERE source_kind=? AND source_id IN (SELECT value FROM json_each(?)) GROUP BY source_id`,
    movementSource.reversal, JSON.stringify(sourceIds),
  );
  return new Map(found.map(({ sourceId, date }) => [sourceId, date]));
}

const adjustmentHead = movementId.extend({ version: z.number(), date: movement.shape.date });
const adjustmentText = adjustmentHead.extend({ number: z.string().nullable(), at: movement.shape.created_at, text: z.string() });
const adjustmentColumns = `m.id,m.date,
  1+coalesce((SELECT max(r.id) FROM stock_movement_revisions r WHERE r.movement_id=m.id),0) AS version`;
/** 盘点流水的 action（盘点改动记号的触发器也用它，adjustment-changes.ts） */
export const adjustmentAction = 'adjust';

/** 盘点流水的表头，按登记顺序；给了 ids 只看这几条（按编号找，先后和不给时一样） */
export function adjustmentHeads(db: DatabaseSync, ids?: readonly string[]) {
  if (ids?.length === 0) return [];
  if (ids)
    return many(
      db, adjustmentHead,
      `SELECT ${adjustmentColumns} FROM stock_movements m
        WHERE m.id IN (SELECT value FROM json_each(?)) AND m.action=? ORDER BY m.rowid`,
      JSON.stringify(ids), adjustmentAction,
    );
  return many(
    db, adjustmentHead,
    `SELECT ${adjustmentColumns} FROM stock_movements m WHERE m.action=? ORDER BY m.rowid`,
    adjustmentAction,
  );
}

export function adjustmentTexts(db: DatabaseSync, ids: readonly string[]) {
  if (!ids.length) return [];
  // 显示文字不参与指纹。内容沿用 SQLite JSON 及其键的顺序。
  return many(
    db, adjustmentText,
    `SELECT ${adjustmentColumns},
      (SELECT i.name||coalesce(' '||nullif(trim(json_extract(i.document,'$.specification')),''),'')||' '||
        CASE WHEN m.delta_units>0 THEN '+' WHEN m.delta_units<0 THEN '-' ELSE '' END||
        (abs(m.delta_units)/1000)||rtrim(rtrim('.'||substr('00'||(abs(m.delta_units)%1000),-3),'0'),'.')||' '||i.unit
        FROM stock_items i WHERE i.id=m.item_id) AS number,
      m.created_at AS at,
      json_object('stockId',m.item_id,'deltaUnits',m.delta_units,'reason',m.notes,'createdAt',m.created_at) AS text
      FROM json_each(?) j CROSS JOIN stock_movements m ON m.id=j.value WHERE m.action=? ORDER BY j.key`,
    JSON.stringify(ids), adjustmentAction,
  );
}

export function adjustmentIdsThrough(db: DatabaseSync, date: string): string[] {
  return many(db, movementId, 'SELECT id FROM stock_movements WHERE action=? AND date<=?', adjustmentAction, date).map((r) => r.id);
}

export function maxMovementRowid(db: DatabaseSync): number {
  return count(db, 'SELECT coalesce(max(rowid),0) FROM stock_movements');
}

const deliverySource = z.object({ sourceId: z.string() });
const deliveryTotal = z.object({
  orderId: movement.shape.customer_order_id, productId: item.shape.product_id,
  itemId: movement.shape.item_id, unit: item.shape.unit, quantity: z.number(),
});
const deliveryInMonth = 'm.source_kind=? AND m.delta_units<0 AND substr(m.date,1,7)=?';

export function deliverySourceIds(db: DatabaseSync, month: string): string[] {
  return many(
    db, deliverySource,
    `SELECT DISTINCT m.source_id AS sourceId FROM stock_movements m WHERE ${deliveryInMonth} AND m.source_id IS NOT NULL`,
    movementSource.delivery, month,
  ).map(({ sourceId }) => sourceId);
}

export function deliveryTotals(db: DatabaseSync, month: string, sourceIds: readonly string[]) {
  if (!sourceIds.length) return [];
  return many(
    db, deliveryTotal,
    `SELECT m.customer_order_id AS orderId,s.product_id AS productId,m.item_id AS itemId,s.unit,sum(-m.delta_units) AS quantity
      FROM stock_movements m JOIN stock_items s ON s.id=m.item_id WHERE ${deliveryInMonth}
      AND m.source_id IN (SELECT value FROM json_each(?))
      GROUP BY m.customer_order_id,s.product_id,m.item_id`,
    movementSource.delivery, month, JSON.stringify(sourceIds),
  );
}

/** 按来源取流水，按登记先后（seq，不看写入时间） */
export function sourceMovements(db: DatabaseSync, { kinds, ids }: { kinds: readonly string[]; ids: readonly string[] }) {
  if (!ids.length || !kinds.length) return [];
  return many(
    db, rows.stock_movements,
    'SELECT * FROM stock_movements WHERE source_kind IN (SELECT value FROM json_each(?)) AND source_id IN (SELECT value FROM json_each(?)) ORDER BY seq',
    JSON.stringify(kinds), JSON.stringify(ids),
  );
}

/** 一张单据的流水按库存品合计，保留库存品首次出现的顺序。 */
export function sourceTotals(db: DatabaseSync, kind: string, id: string): Map<number, number> {
  const totals = new Map<number, number>();
  for (const r of many(
    db, rows.stock_movements.pick({ item_id: true, delta_units: true }),
    'SELECT item_id,delta_units FROM stock_movements WHERE source_kind=? AND source_id=?',
    kind, id,
  )) totals.set(r.item_id, (totals.get(r.item_id) || 0) + r.delta_units);
  return totals;
}

/** 这个库存品最近登记的几次出库的备注（按登记先后倒排，不看写入时间） */
export function recentOutboundNotes(db: DatabaseSync, stockId: number): string[] {
  return many(
    db, rows.stock_movements.pick({ notes: true }),
    "SELECT notes FROM stock_movements WHERE item_id=? AND delta_units<0 AND notes<>'' ORDER BY seq DESC LIMIT 5",
    stockId,
  ).map((r) => r.notes);
}
