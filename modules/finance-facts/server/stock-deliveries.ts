import type { DatabaseSync } from 'node:sqlite';
import { flowStatus } from '../../flow/shared/index.js';
import { flowForFinanceFacts } from '../../flow/server/index.js';
import { operationsForFinanceFacts } from '../../operations/server/index.js';
import { customersOf } from './orders.js';

/** 本月有效送货的出库量，按订单、客户、产品、库存品合计。 */
export function deliveryOutflows(db: DatabaseSync, period: string) {
  const sources = operationsForFinanceFacts.deliverySourceIds(db, period);
  const confirmed = flowForFinanceFacts.documentsByIds(db, sources)
    .filter((doc) => doc.kind === 'delivery' && doc.status === flowStatus.confirmed)
    .map((doc) => doc.requestedId);
  const totals = operationsForFinanceFacts.deliveryTotals(db, period, confirmed);
  const customers = customersOf(db, totals.map((row) => row.orderId));
  return totals.map(({ orderId, productId, itemId, unit, quantity }) => ({
    orderId, customerId: orderId === null ? null : (customers.get(orderId) ?? null), productId, itemId, unit, quantity,
  }));
}
