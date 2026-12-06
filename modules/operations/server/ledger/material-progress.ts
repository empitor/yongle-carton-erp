import type { salesRegistry } from '../../../sales/server/index.js';
import type { DatabaseSync } from 'node:sqlite';
import { z } from 'zod';
import type { purchaseBusinessStatuses } from '../../shared/index.js';
import { many } from '../../../core/server/index.js';

const CANCELLED: (typeof purchaseBusinessStatuses)[number] = '已取消';
/** 有采购的订单的订料进度（没采购的 none 不记） */
type MaterialProgress = ReturnType<Parameters<(typeof salesRegistry)['registerOperations']>[0]['materialByOrder']> extends ReadonlyMap<number, infer P>
  ? P
  : never;

/** 每张订单的采购明细里还没到齐的、到过货的行数 */
const materialRow = z.object({ id: z.number(), open: z.number(), touched: z.number() });

/** 每张订单的订料进度：按有效采购明细的到货算 */
export function materialByOrder(db: DatabaseSync, orderIds: readonly number[] | undefined) {
  const material = new Map<number, MaterialProgress>();
  const amounts = `SELECT COALESCE(l.customer_order_id,p.customer_order_id) AS id,
    SUM(l.received_units<l.quantity_units) AS open,SUM(l.received_units>0) AS touched
    FROM purchases p JOIN purchase_lines l ON l.purchase_id=p.id WHERE p.status!=?`;
  // 每行算在它自己关联的订单上，没有就跟采购单头走。部分范围先按关联索引圈出采购单。
  const ids = JSON.stringify(orderIds ?? []);
  const found = orderIds === undefined
    ? many(db, materialRow, `SELECT * FROM (${amounts} GROUP BY 1) WHERE id IS NOT NULL`, CANCELLED)
    : many(
      db, materialRow, `SELECT * FROM (${amounts} AND p.id IN (
        SELECT id FROM purchases WHERE customer_order_id IN (SELECT value FROM json_each(?))
        UNION SELECT purchase_id FROM purchase_lines WHERE customer_order_id IN (SELECT value FROM json_each(?))
      ) GROUP BY 1) WHERE id IN (SELECT value FROM json_each(?))`,
      CANCELLED, ids, ids, ids,
    );
  for (const row of found)
    material.set(row.id, !row.open ? 'done' : row.touched ? 'partial' : 'pending');
  return material;
}
