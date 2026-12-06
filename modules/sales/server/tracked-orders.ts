import { sales } from './records.js';
import type { Order, TrackedOrder } from '../shared/index.js';
import type { ShippingProgress } from './sockets/sales-for-flow.js';
import { quantityString, UNITS_PER_QUANTITY } from '../../core/shared/index.js';
import { notFound, type Store } from '../../core/server/index.js';
import { requireFlowHooks, requireOperationsHooks } from './registry.js';

export const ORDER_NOT_FOUND = '订单不存在';

function shippingLineStatus(planned: number, shipped: number): ShippingProgress {
  return shipped >= planned ? '已发完' : shipped > 0 ? '部分发货' : '未发货';
}
/** 按千分整数计算剩余数，避免用小数直接相减。 */
export function lineShippingProgress(quantity: number, shipped: number) {
  const planned = Math.round(quantity * UNITS_PER_QUANTITY);
  return {
    shippedQuantity: Number(quantityString(shipped)),
    remainingQuantity: Number(quantityString(Math.max(0, planned - shipped))),
    shippingStatus: shippingLineStatus(planned, shipped),
  };
}
// 仅由后端在读取真实有效单据后调用；界面、报表及工具直接使用返回结果。
/** 进度的取值就是传进来的三种说法（S 按这三个推，不按 states 推，states 是 any 时进度也不会变成 any） */
export function fulfillmentSummary<S extends string>(states: readonly NoInfer<S>[], complete: S, partial: S, empty: S) {
  const completedLines = states.filter((s) => s === complete).length;
  return {
    progress:
      states.length && completedLines === states.length
        ? complete
        : states.some((s) => s !== empty)
          ? partial
          : empty,
    completedLines,
    totalLines: states.length,
  };
}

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
