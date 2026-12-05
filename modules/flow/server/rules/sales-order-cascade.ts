import { randomUUID } from 'node:crypto';
import type { FlowDocView } from '../../shared/index.js';
import type { Order, TrackedOrder } from '../../../sales/shared/index.js';
import { exists, requireLocalAdministrator, type Actor, type Store } from '../../../core/server/index.js';
import { DatabaseMaintenanceService, deleteAfterSnapshot, type TakenSnapshot } from '../../../lifecycle/server/index.js';
import { referencingDocuments } from '../documents/document-lookups.js';
import { detachTasks, moveDeliveries, retainDeliveryLines } from './order-edit-cascade.js';
import { FlowService } from './service.js';

type Delivery = FlowDocView<'delivery'>;

/**
 * 改订单前先从送货单拿走将删除的订单明细。整张都要拿走时，删除引擎复用销售保存入口拍好的快照。
 */
export function prepareOrderEdit(
  store: Store,
  before: Order,
  lines: readonly { id?: number }[],
  actor: Actor,
  snapshot: TakenSnapshot,
) {
  requireLocalAdministrator(actor);
  const keep = new Set(lines.flatMap((l) => (l.id ? [l.id] : []))),
    flow = new FlowService(store),
    engine = new DatabaseMaintenanceService(store);
  const deliveries = referencingDocuments(store, 'delivery', 'order_id', [before.id]);
  for (const d of flow.list('delivery', true, undefined, deliveries)) {
    const next = d.lines.filter((l) => l.orderId !== before.id || keep.has(l.orderLineId));
    if (next.length === d.lines.length) continue;
    if (next.length) retainDeliveryLines(store, d, next, actor);
    else deleteWholeDelivery(engine, d, actor, snapshot);
  }
}

/** 整张送货单删除后保留库存数量，原出入库流水改成独立的“系统维护”流水。 */
function deleteWholeDelivery(engine: DatabaseMaintenanceService, d: Delivery, actor: Actor, snapshot: TakenSnapshot) {
  const selection = { module: 'delivery', items: [{ id: d.id, version: d.version }], inventoryPolicy: 'preserve' },
    p = engine.preview(selection, actor);
  deleteAfterSnapshot(engine, { ...selection, requestId: randomUUID(), deletionDigest: p.digest }, actor, 'order-edit', snapshot);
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
