import { rows } from '../../schema/rows.js';
import type { DatabaseSync } from 'node:sqlite';
import { salesForOperations } from '../../../sales/server/index.js';
import { salesDeletion } from '../../../sales/shared/index.js';
import type { stockKind } from '../../shared/index.js';
import { z } from 'zod';
import type { Store } from '../../../core/server/index.js';
import { many, one } from '../../../core/server/index.js';

function snapshotFor(table: Parameters<typeof versionsFor>[1]) {
  return (store: Store, id: number) => [table, id, versionsFor(store.db, table, [id])[0]?.version, store.archived(table, id)] as const;
}

export const referenceSnapshots = {
  supplier: snapshotFor('suppliers'),
  purchase: snapshotFor('purchases'),
  stock: snapshotFor('stock_items'),
  stockArchived: (store: Store, id: number) => store.archived('stock_items', id),
};

/*
 * 采购库存的轻量只读：按编号或条件只取几列（版本号、余额、编号、名称），不组装视图。
 * 给上层核对“数据变没变”（助手确认卡片的数据版本）、挑出要读的记录、体检用；要完整的样子读服务和单据流转的 views。
 */

type StockKind = (typeof stockKind.values)[number];
const version = { id: z.number(), version: z.number(), archived: z.number() };
const namedVersion = z.object({ ...version, name: z.string() });
const numberedVersion = z.object({ ...version, number: z.string() });
const stockVersion = namedVersion.extend({ balance: z.number() });
/** 客户、供应商、产品、库存品的版本号（含归档的，带归档标记和名称），按编号排；库存品不算结余（要结余用 stockVersions） */
export function namedVersions(store: Store, table: 'customers' | 'suppliers' | 'products' | 'stock_items') {
  if (table !== 'suppliers' && table !== 'stock_items') return salesForOperations.namedVersions(store, table);
  const archived = store.archivedIds(table);
  const found =
    table === 'suppliers'
      ? many(store.db, namedVersion.omit({ archived: true }), 'SELECT id,version,name FROM suppliers ORDER BY id')
      : many(store.db, namedVersion.omit({ archived: true }), 'SELECT id,version,name FROM stock_items ORDER BY id');
  return found.map((r) => ({ ...r, archived: Number(archived.has(r.id)) }));
}

/** 订单、采购单的版本号（含归档的，带归档标记和单号），按编号排 */
export function numberedVersions(store: Store, table: 'orders' | 'purchases') {
  if (table === salesDeletion.orderTable) return salesForOperations.numberedVersions(store);
  const archived = store.archivedIds(table);
  return many(store.db, numberedVersion.omit({ archived: true }), 'SELECT id,version,number FROM purchases ORDER BY id')
    .map((r) => ({ ...r, archived: Number(archived.has(r.id)) }));
}

/** 库存品的版本号和库存余额（流水的合计，千分之一的单位）；不给种类就是全部 */
export function stockVersions(store: Store, kind?: StockKind) {
  const archived = store.archivedIds('stock_items');
  const found = many(
    store.db, stockVersion.omit({ archived: true }),
    `SELECT s.id,s.version,s.name,COALESCE((SELECT SUM(m.delta_units) FROM stock_movements m WHERE m.item_id=s.id),0) AS balance
      FROM stock_items s WHERE (? IS NULL OR s.kind=?) ORDER BY s.id`,
    kind ?? null, kind ?? null,
  );
  return found.map((r) => ({ ...r, archived: Number(archived.has(r.id)) }));
}

export function versionsFor(db: DatabaseSync, table: 'suppliers' | 'purchases' | 'stock_items', ids: readonly number[]) {
  const versionRow = rows.purchases.pick({ id: true, version: true });
  if (!ids.length) return [];
  const list = JSON.stringify(ids);
  switch (table) {
    case 'suppliers':
      return many(db, versionRow, 'SELECT id,version FROM suppliers WHERE id IN (SELECT value FROM json_each(?)) ORDER BY id', list);
    case 'purchases':
      return many(db, versionRow, 'SELECT id,version FROM purchases WHERE id IN (SELECT value FROM json_each(?)) ORDER BY id', list);
    case 'stock_items':
      return many(db, versionRow, 'SELECT id,version FROM stock_items WHERE id IN (SELECT value FROM json_each(?)) ORDER BY id', list);
  }
}

export function stockVersionForRaw(db: DatabaseSync, rawKey: string) {
  return one(db, rows.stock_items.pick({ id: true, version: true }), 'SELECT id,version FROM stock_items WHERE raw_key=?', rawKey);
}

export function stockDigestRows(db: DatabaseSync, stockIds: readonly number[], productIds: readonly number[]) {
  return many(
    db, rows.stock_items.pick({ id: true, kind: true, unit: true, product_id: true, version: true }),
    `SELECT id,kind,unit,product_id,version FROM stock_items WHERE id IN (
      SELECT value FROM json_each(?) UNION
      SELECT id FROM stock_items WHERE kind='finished' AND product_id IN (SELECT value FROM json_each(?))
    ) ORDER BY id`,
    JSON.stringify(stockIds), JSON.stringify(productIds),
  );
}

export function batchMembers(db: DatabaseSync, batchIds: readonly number[]) {
  if (!batchIds.length) return [];
  return many(
    db, rows.order_batch_purchases,
    'SELECT batch_id,purchase_id FROM order_batch_purchases WHERE batch_id IN (SELECT value FROM json_each(?)) ORDER BY batch_id,purchase_id',
    JSON.stringify(batchIds),
  );
}

/** 按编号批量取（json_each 收一串编号） */
const IN_IDS = ' IN (SELECT value FROM json_each(?))';
/** 订了这几种产品的订单编号 */
export function orderIdsOfProducts(store: Store, productIds: readonly number[]) {
  return salesForOperations.orderIdsFor(store, { productIds });
}
/** 这几种产品的成品库存品编号 */
export function finishedIdsOfProducts(store: Store, productIds: readonly number[]) {
  if (!productIds.length) return [];
  const sql = "SELECT id FROM stock_items WHERE kind='finished' AND product_id" + IN_IDS;
  return many(store.db, rows.stock_items.pick({ id: true }), sql, JSON.stringify(productIds)).map((r) => r.id);
}
/** 结余为 0 的原材料编号（没有流水也算 0，归档的也在内）：今日页的“没库存了”，在 SQL 里按库存品合计流水，不读全部库存品 */
export function emptyRawIds(store: Store) {
  const sql = "SELECT id FROM stock_items s WHERE kind='raw' AND COALESCE((SELECT SUM(delta_units) FROM stock_movements WHERE item_id=s.id),0)=0";
  return many(store.db, rows.stock_items.pick({ id: true }), sql).map((r) => r.id);
}
/** 订货单的单号：订货单编号 → 单号 */
export function batchNumbers(store: Store, ids: readonly number[]) {
  if (!ids.length) return new Map<number, string>();
  const sql = 'SELECT id,number FROM order_batches WHERE id' + IN_IDS;
  return new Map(many(store.db, rows.order_batches.pick({ id: true, number: true }), sql, JSON.stringify(ids)).map((b) => [b.id, b.number]));
}
/**
 * 一笔流水落在哪个库存品、哪一天：按它筛流水列表（同一库存品同一天的几笔）就能找到这一笔，
 * 不用读全部流水。没有这笔流水是 undefined。
 */
export function movementScope(store: Store, id: string) {
  const row = one(store.db, rows.stock_movements.pick({ item_id: true, date: true }), 'SELECT item_id,date FROM stock_movements WHERE id=?', id);
  return row && { itemId: row.item_id, start: row.date, end: row.date };
}
/** 库存为负的库存品（体检用）：名称、单位、余额（千分之一的单位），最多 limit 个 */
export function negativeStock(store: Store, limit: number) {
  return many(
    store.db,
    rows.stock_items.pick({ name: true, unit: true }).extend({ units: z.number() }),
    'SELECT i.name,i.unit,SUM(m.delta_units) AS units FROM stock_movements m JOIN stock_items i ON i.id=m.item_id GROUP BY m.item_id HAVING SUM(m.delta_units)<0 LIMIT ?',
    limit,
  );
}
