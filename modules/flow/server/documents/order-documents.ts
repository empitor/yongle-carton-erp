import type { Store } from '../../../core/server/index.js';
import { referencingDocuments } from './document-lookups.js';
import { list } from './read.js';

/*
 * 按订单读挂着它的生产任务和送货单：订单详情的关联业务、助手安排生产的试算共用这一份圈法。
 */

/**
 * 几张订单各自的生产任务和送货单（含已归档的），和 orderIds 一一对应：按单据关联一次圈出来读齐，
 * 再按单上记的订单核对（任务的 orderIds、送货单明细的 orderId）。
 */
export function orderDocuments(store: Store, orderIds: readonly number[]) {
  const tasks = list(store, 'task', true, undefined, referencingDocuments(store, 'task', 'order_id', orderIds)),
    deliveries = list(store, 'delivery', true, undefined, referencingDocuments(store, 'delivery', 'order_id', orderIds));
  return orderIds.map((id) => ({
    tasks: tasks.filter((t) => t.orderIds.includes(id)),
    deliveries: deliveries.filter((d) => d.lines.some((l) => l.orderId === id)),
  }));
}
