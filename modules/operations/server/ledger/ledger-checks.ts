import { rows } from '../../schema/rows.js';
import type { DatabaseSync } from 'node:sqlite';
import { z } from 'zod';
import { many } from '../../../core/server/index.js';
import { ledgerOrder } from './ledger.js';

/*
 * 库存流水的体检（只读，不改数据）：单据流转按单据状态挑出来源，这里按来源合计流水；逐笔结余在这里整表重算。
 * 按来源合计都是一条分组的 SQL，不逐个库存品、逐张单据查；逐笔重算按入账顺序把流水整表读一遍、在这里累计。
 */

const item = rows.stock_items.pick({ name: true, unit: true });
const sourceRow = item.extend({ sourceId: z.string(), units: z.number(), count: z.number() });
/**
 * 这些来源（流水来源种类、单据编号）名下的流水，按单据和库存品合计：净额（千分整数）、笔数。
 * 体检拿它核对已撤销的单据名下冲平、待核对和已取消的单据没有流水，怎么筛由调用方定。
 */
export function sourceMovementTotals(
  db: DatabaseSync,
  q: { kinds: readonly string[]; ids: readonly string[] },
) {
  if (!q.kinds.length || !q.ids.length) return [];
  return many(
    db, sourceRow,
    `SELECT m.source_id AS sourceId,i.name,i.unit,SUM(m.delta_units) AS units,COUNT(*) AS count
      FROM stock_movements m JOIN stock_items i ON i.id=m.item_id
      WHERE m.source_kind IN (SELECT value FROM json_each(?)) AND m.source_id IN (SELECT value FROM json_each(?))
      GROUP BY m.source_id,m.item_id ORDER BY m.source_id,i.name`,
    JSON.stringify(q.kinds), JSON.stringify(q.ids),
  );
}

/**
 * 这几种来源种类下挂了编号的全部流水，按单据和库存品合计（同上）。体检核对已生效的单据没有冲回流水用：
 * 冲回流水只有几笔，先全部合计、再由调用方按编号查单据状态，不必先读出几乎全部单据的编号。
 */
export function kindMovementTotals(db: DatabaseSync, kinds: readonly string[]) {
  if (!kinds.length) return [];
  return many(
    db, sourceRow,
    `SELECT m.source_id AS sourceId,i.name,i.unit,SUM(m.delta_units) AS units,COUNT(*) AS count
      FROM stock_movements m JOIN stock_items i ON i.id=m.item_id
      WHERE m.source_kind IN (SELECT value FROM json_each(?)) AND m.source_id IS NOT NULL
      GROUP BY m.source_id,m.item_id ORDER BY m.source_id,i.name`,
    JSON.stringify(kinds),
  );
}

const orphanRow = item.extend({ units: z.number(), count: z.number() });
/**
 * 这些来源种类的流水里，挂的编号不在 ids 里（含没挂编号的）：按库存品合计净额（千分整数）、笔数，按名称排。
 * ids 是调用方那边现在还在的单据编号；体检拿它找挂在已不存在的单据上的流水。
 */
export function orphanMovementTotals(db: DatabaseSync, q: { kinds: readonly string[]; ids: readonly string[] }) {
  if (!q.kinds.length) return [];
  return many(
    db, orphanRow,
    `SELECT i.name,i.unit,SUM(m.delta_units) AS units,COUNT(*) AS count
      FROM stock_movements m JOIN stock_items i ON i.id=m.item_id
      WHERE m.source_kind IN (SELECT value FROM json_each(?))
        AND (m.source_id IS NULL OR m.source_id NOT IN (SELECT value FROM json_each(?)))
      GROUP BY m.item_id ORDER BY i.name,m.item_id`,
    JSON.stringify(q.kinds), JSON.stringify(q.ids),
  );
}

const movementRow = rows.stock_movements.pick({ item_id: true, delta_units: true, before_units: true, after_units: true });
const itemRow = item.extend({ id: z.number() });
/**
 * 逐笔重算前后结余对不上的库存品（按入账顺序，和 rebalanceMovements 同一个顺序）：
 * 对不上的笔数、按流水合计的库存、最后一笔流水上记的结余（都是千分整数），按名称排。
 * 整表按入账顺序读一遍（走主键、不排序）、按库存品累计，比按库存品分窗口排序的 SQL 快得多。
 */
export function ledgerMismatches(db: DatabaseSync) {
  const byItem = new Map<number, { wrong: number; units: number; recorded: number }>();
  const movements = many(
    db, movementRow, 'SELECT item_id,delta_units,before_units,after_units FROM stock_movements ORDER BY ' + ledgerOrder,
  );
  for (const m of movements) {
    const r = byItem.get(m.item_id) ?? { wrong: 0, units: 0, recorded: 0 };
    const before = r.units;
    r.units += m.delta_units;
    if (m.before_units !== before || m.after_units !== r.units) r.wrong++;
    r.recorded = m.after_units;
    byItem.set(m.item_id, r);
  }
  const wrongIds = [...byItem].filter(([, r]) => r.wrong > 0).map(([id]) => id);
  if (!wrongIds.length) return [];
  // 按名称排交给 SQLite（按字节比），不用 JS 的字符串比较：两边对少数字符排法不同
  const items = many(
    db, itemRow, 'SELECT id,name,unit FROM stock_items WHERE id IN (SELECT value FROM json_each(?)) ORDER BY name,id',
    JSON.stringify(wrongIds),
  );
  return items.flatMap(({ id, name, unit }) => {
    const r = byItem.get(id);
    return r ? [{ name, unit, ...r }] : [];
  });
}
