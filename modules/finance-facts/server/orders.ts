import type { DatabaseSync } from 'node:sqlite';
import { salesReads } from '../../sales/server/index.js';

type Ordered = { id: number; number: string; date: string; party: string; amount: number; displayStatus: string };

/** 月度台账只显示订单的状态文字；哪些订单计入接单由销售判定。 */
function between(db: DatabaseSync, from: string, to: string): Ordered[] {
  return salesReads.ordersBetween(db, from, to).map((row) => ({
    id: row.id,
    number: row.number,
    date: row.order_date,
    party: row.customer_name,
    amount: row.total_cents,
    displayStatus: row.status,
  }));
}

export const orders = { between };

/** 只查流水实际关联到的订单，一批只取一次。 */
export function customersOf(db: DatabaseSync, orderIds: Iterable<number | null>) {
  const ids = new Set<number>();
  for (const id of orderIds) if (id !== null) ids.add(id);
  return salesReads.orderCustomers(db, [...ids]);
}
