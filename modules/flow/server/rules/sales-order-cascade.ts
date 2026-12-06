import { randomUUID } from 'node:crypto';
import type { FlowDocView } from '../../shared/index.js';
import type { Order, TrackedOrder } from '../../../sales/shared/index.js';
import { exists, requireLocalAdministrator, type Actor, type Store } from '../../../core/server/index.js';
import { lifecycleForFlow } from '../../../lifecycle/server/index.js';
import { detachTasks, moveDeliveries, orderDeliveries, retainDeliveryLines, tasksToDetach } from './order-edit-cascade.js';
import { FlowService } from './service.js';

/** 改订单前拍过快照的凭证（删除归档的删除引擎 deleteAfterSnapshot 要的那个） */
type TakenSnapshot = Parameters<ReturnType<(typeof lifecycleForFlow)['deletions']>['deleteAfterSnapshot']>[3];

type Delivery = FlowDocView<'delivery'>;

/** 要拿走这张订单删掉的明细的送货单，和它留下的行（留下的为空就整张删） */
type DeliveryChange = { delivery: Delivery; lines: Delivery['lines'] };

/**
 * 本机管理员改订单的连带方案，改之前算（只读）：哪些送货单要拿走删掉的明细或整张删、要不要把送货单搬到新客户、
 * 要不要让生产任务不再挂这张订单。touchesDocuments 为真时客户产品订单（save-order.ts）改之前拍整库快照，
 * 再在保存点里 apply 照算好的先动送货单；换客户和生产任务由保存后的 finishOrderEdit 按同一份圈法
 * （order-edit-cascade.ts 的 orderDeliveries、tasksToDetach）去做。
 */
export function planOrderEdit(
  store: Store,
  before: Order,
  next: { customerId: number; lines: readonly { id?: number; productId: number }[] },
) {
  const keep = new Set(next.lines.flatMap((l) => (l.id ? [l.id] : []))),
    flow = new FlowService(store),
    linked = orderDeliveries(store, flow, before.id);
  const deliveries = linked.flatMap((delivery): DeliveryChange[] => {
    const lines = delivery.lines.filter((l) => l.orderId !== before.id || keep.has(l.orderLineId));
    return lines.length === delivery.lines.length ? [] : [{ delivery, lines }];
  });
  const moves = before.customerId !== next.customerId && linked.length > 0;
  return {
    touchesDocuments: deliveries.length > 0 || moves || tasksToDetach(store, flow, before.id, next.lines).length > 0,
    apply: (actor: Actor, snapshot: TakenSnapshot) => prepareOrderEdit(store, deliveries, actor, snapshot),
  };
}

/** 改订单前先从送货单拿走将删除的订单明细。整张都要拿走时，删除引擎复用销售保存入口拍好的快照。 */
function prepareOrderEdit(store: Store, deliveries: readonly DeliveryChange[], actor: Actor, snapshot: TakenSnapshot) {
  requireLocalAdministrator(actor);
  const engine = lifecycleForFlow.deletions(store);
  for (const { delivery, lines } of deliveries) {
    if (lines.length) retainDeliveryLines(store, delivery, lines, actor);
    else deleteWholeDelivery(engine, delivery, actor, snapshot);
  }
}

/** 整张送货单删除后保留库存数量，原出入库流水改成独立的“系统维护”流水。 */
function deleteWholeDelivery(engine: ReturnType<(typeof lifecycleForFlow)['deletions']>, d: Delivery, actor: Actor, snapshot: TakenSnapshot) {
  const selection = { module: 'delivery', items: [{ id: d.id, version: d.version }], inventoryPolicy: 'preserve' },
    p = engine.preview(selection, actor);
  engine.deleteAfterSnapshot({ ...selection, requestId: randomUUID(), deletionDigest: p.digest }, actor, 'order-edit', snapshot);
}

/**
 * 本机管理员保存订单后，在同一保存点内完成单据连带，按需重算这张订单的进度。
 * 到货数、库存结余、订单合计不用重算：连带只改单据内容、出库流水整笔改挂（数量和顺序不变），不碰到货和退货；
 * 订单合计保存订单时已写好；整张删掉的送货单由删除引擎删完自己重算。
 */
export function finishOrderEdit(store: Store, before: TrackedOrder, after: Order, actor: Actor) {
  const flow = new FlowService(store);
  const detachedTask = detachTasks(store, flow, after);
  if (before.customerId !== after.customerId) moveDeliveries(store, { flow, after, actor });
  if (
    detachedTask ||
    exists(store.db, 'SELECT 1 FROM flow_refs WHERE order_id=?', after.id) ||
    before.lines.some((l) => l.shippedQuantity > 0)
  )
    flow.refreshOrderProgress([after.id]);
}

/** 普通保存后有单据关联才重算进度，状态没变时保留订单版本。 */
export function refreshSavedOrder(store: Store, orderId: number) {
  const linked = exists(store.db, 'SELECT 1 FROM flow_refs WHERE order_id=? LIMIT 1', orderId);
  if (linked) new FlowService(store).refreshOrderProgress([orderId], true);
  return linked;
}
