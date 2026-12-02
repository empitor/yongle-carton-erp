import { sales } from './records.js';
import { fulfillmentSummary, lineShippingProgress, type Order, type TrackedOrder } from '../shared/index.js';
import { notFound, type Store } from '../../core/server/index.js';
import { requireFlowHooks, requireOperationsHooks } from './registry.js';

export const ORDER_NOT_FOUND = '订单不存在';

/** 为已经读出的订单补进度：送货和订料分别按订单编号一次读齐。 */
export function trackOrders(store: Store, orders: readonly Order[]): TrackedOrder[] {
  const flow = requireFlowHooks(), operations = requireOperationsHooks();
  if (!orders.length) return [];
  const ids = orders.map((order) => order.id);
  const shipped = flow.shippedByLine(store, ids);
  const material = operations.materialByOrder(store, ids);
  return orders.map(({ costCents, lines, ...head }) => {
    const trackedLines = lines.map((line) => ({
      ...line,
      ...lineShippingProgress(line.quantity, shipped.get(line.id) ?? 0),
    }));
    const shippingSummary = fulfillmentSummary(
      trackedLines.map((line) => line.shippingStatus),
      '已发完',
      '部分发货',
      '未发货',
    );
    return {
      ...head,
      shippingProgress: shippingSummary.progress,
      shippingSummary,
      materialProgress: material.get(head.id) ?? 'none',
      costCents,
      lines: trackedLines,
    };
  });
}

export function trackedOrder(store: Store, id: number, includeArchived = false): TrackedOrder | undefined {
  const order = sales(store).order(id, includeArchived);
  return order && trackOrders(store, [order])[0];
}

export function requireTrackedOrder(store: Store, id: number, includeArchived: boolean) {
  return trackedOrder(store, id, includeArchived) ?? notFound(ORDER_NOT_FOUND);
}
