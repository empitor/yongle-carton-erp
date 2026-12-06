import type { Store } from '../../core/server/index.js';
import { flowForOverview } from '../../flow/server/index.js';
import { flowEntity, type FlowDocView } from '../../flow/shared/index.js';
import { operationsForOverview } from '../../operations/server/index.js';
import type { PurchaseView, StockItemView } from '../../operations/shared/index.js';
import type { TrackedOrder } from '../../sales/shared/index.js';

type PurchaseLink = ReturnType<typeof operationsForOverview.purchaseOrderLinks>[number];
/** 今日页按编号要读的（asked）和读到的：生产任务、采购单、库存品、待送货单 */
export type TodayReads = {
  active: TrackedOrder[];
  links: readonly PurchaseLink[];
  purchases: PurchaseView[];
  finishedIds: readonly number[];
  items: StockItemView[];
  tasks: FlowDocView<'task'>[];
  draftIds: readonly number[];
  pendingDeliveries: FlowDocView<'delivery'>[];
};

/**
 * 今日页（core 的 storedData.skipUnreadable 里）略过了读不出来的记录时，下一步算不准的订单编号：
 * 挂着被略过的生产任务、采购单、待送货单的订单；被略过的成品库存品、待送货单牵涉的产品，订了这些产品的订单
 * （成品库存按交期在这几张单之间分，少一份库存或少扣一张待送货单，后面几张分到的都会变）。
 * 这些订单不按“缺了那条”去推下一步（会叫人重复订料、排产、送货），buildToday 不把它们放进按下一步分的几栏。
 * 被略过的 = 按编号要读、没读到、又不是已归档的（读的时候只去掉归档的，别的没读到就是内容读不出来）。
 * 平时什么都没略过，只多一句按订单找生产任务；有略过的才逐条找它挂的订单、产品。
 */
export function ordersWithSkipped(store: Store, read: TodayReads): Set<number> {
  const skipped = (asked: readonly number[], got: readonly { id: number }[], entity: string) => {
    const have = new Set(got.map((r) => r.id)),
      gone = [...new Set(asked)].filter((id) => !have.has(id)),
      archived = store.archivedAmong(entity, gone);
    return gone.filter((id) => !archived.has(id));
  };
  const orders = new Set<number>(),
    products = new Set<number>();
  const purchases = new Set(skipped(read.links.map((l) => l.purchase_id), read.purchases, 'purchases'));
  for (const l of read.links) if (purchases.has(l.purchase_id)) orders.add(l.order_id);
  const taskIds = flowForOverview.referencingDocuments(store, 'task', 'order_id', read.active.map((o) => o.id));
  const documents = [
    ...skipped(taskIds, read.tasks, flowEntity('task')).map((id) => ({ id, withProducts: false })),
    ...skipped(read.draftIds, read.pendingDeliveries, flowEntity('delivery')).map((id) => ({ id, withProducts: true })),
  ];
  for (const d of documents)
    for (const ref of flowForOverview.parentLinks(store, d.id)) {
      if (ref.order_id !== null) orders.add(ref.order_id);
      if (d.withProducts && ref.product_id !== null) products.add(ref.product_id);
    }
  const stocks = new Set(skipped(read.finishedIds, read.items, 'stock_items'));
  if (stocks.size)
    for (const productId of new Set(read.active.flatMap((o) => o.lines.map((l) => l.productId))))
      if (operationsForOverview.finishedIdsOfProducts(store, [productId]).some((id) => stocks.has(id))) products.add(productId);
  for (const o of read.active) if (o.lines.some((l) => products.has(l.productId))) orders.add(o.id);
  return orders;
}
