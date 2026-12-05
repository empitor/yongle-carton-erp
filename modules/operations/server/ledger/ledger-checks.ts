import { rows } from '../../schema/rows.js';
import type { DatabaseSync } from 'node:sqlite';
import { z } from 'zod';
import { many } from '../../../core/server/index.js';
import { ledgerOrder } from './ledger.js';

/*
 * 库存流水的体检（只读，不改数据）：单据流转按单据状态挑出来源，这里按来源合计流水；逐笔结余在这里整表重算。
 * 都是一条分组的 SQL，不逐个库存品、逐张单据查。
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

const ledgerRow = item.extend({ wrong: z.number(), units: z.number(), recorded: z.number() });
/**
 * 逐笔重算前后结余对不上的库存品（按入账顺序，和 rebalanceMovements 同一个顺序）：
 * 对不上的笔数、按流水合计的库存、最后一笔流水上记的结余（都是千分整数），按名称排。
 */
export function ledgerMismatches(db: DatabaseSync) {
  return many(
    db, ledgerRow,
    `WITH r AS (
        SELECT item_id,delta_units,before_units,after_units,SUM(delta_units) OVER w AS running,
          ROW_NUMBER() OVER w AS n,COUNT(*) OVER (PARTITION BY item_id) AS total
        FROM stock_movements WINDOW w AS (PARTITION BY item_id ORDER BY ${ledgerOrder}))
      SELECT i.name,i.unit,SUM(r.before_units<>r.running-r.delta_units OR r.after_units<>r.running) AS wrong,
        SUM(r.delta_units) AS units,MAX(CASE WHEN r.n=r.total THEN r.after_units END) AS recorded
      FROM r JOIN stock_items i ON i.id=r.item_id GROUP BY r.item_id HAVING wrong>0 ORDER BY i.name,r.item_id`,
  );
}
