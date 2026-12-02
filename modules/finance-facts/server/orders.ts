import type { DatabaseSync } from 'node:sqlite';
import { salesReads } from '../../sales/server/index.js';

/** 月度台账的接单记录，状态显示沿用订单上的原值。 */
function between(db: DatabaseSync, from: string, to: string) {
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
