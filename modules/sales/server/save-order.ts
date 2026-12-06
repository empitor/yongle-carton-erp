import { orderSchema, type Order, type OrderInput } from '../shared/index.js';
import { AppError, ConflictError, InputError, audit, inSavepoint, isLocalAdministrator, notFound, type Actor, type Store } from '../../core/server/index.js';
import { lifecycleForSales } from '../../lifecycle/server/index.js';
import { carryOrderProducts, sales, writeOrder } from './records.js';
import { requireFlowHooks, requireOperationsHooks } from './registry.js';
import type { FlowSalesHooks } from './sockets/sales-registry.js';
import { ORDER_NOT_FOUND, requireTrackedOrder, trackOrders } from './tracked-orders.js';

/** 由生产任务和送货单推进，普通录入只选择待确认、已确认或已取消。 */
export const derivedOrderStatuses: readonly string[] = ['生产中', '待发货', '已发货'];

type OrderEdit = { id: number; version: number; includeArchived?: boolean; actor?: Actor };

export function requireOrderHooks() {
  const flow = requireFlowHooks();
  requireOperationsHooks();
  return flow;
}

/** 整张保存保留原状态，确认、退回、取消、恢复各走订单的状态动作。 */
function checkStatusKept(current: string | undefined, next: unknown) {
  if (current !== undefined && typeof next === 'string' && next !== current)
    throw new AppError(
      '保存订单不改状态。确认、退回待确认、取消、恢复请用订单详情里的对应按钮（取消要写原因）。',
      409,
    );
}

export function assertOrderStatusKept(store: Store, id: number, raw: unknown, includeArchived = false) {
  const next = typeof raw === 'object' && raw !== null && 'status' in raw ? raw.status : undefined;
  checkStatusKept(sales(store).order(id, includeArchived)?.status, next);
}

export function saveOrderCommand(store: Store, raw: unknown, edit?: OrderEdit) {
  const flow = requireOrderHooks();
  const input = orderSchema.parse(raw);
  const previous = edit && sales(store).order(edit.id, true);
  // 各入口都只接受单据自动派生的原状态，不允许人工将订单改成另一个派生状态。
  if (input.status !== previous?.status && derivedOrderStatuses.includes(input.status))
    throw new InputError(
      '“' + input.status + '”由生产任务和送货单自动更新，不能手工设置。请通过生产或送货记录推进订单。',
    );
  if (edit && isLocalAdministrator(edit.actor))
    return saveMaintenanceOrder(store, input, edit, edit.actor, flow);
  return saveOrderWithProgress(store, input, edit);
}

function saveMaintenanceOrder(store: Store, input: OrderInput, edit: OrderEdit, actor: Actor, flow: FlowSalesHooks) {
  const { id, version } = edit;
  const before = requireTrackedOrder(store, id, true);
  // 别处先改过：和普通改单（orders.ts 的 updateOrderRow）一样回 409、同一句话
  if (before.version !== version) throw new ConflictError();
  // 改单前先取好已发数量等核对依据，再算这次会不会连带删掉或改动送货单、生产任务（单据流转算，执行也照它）。
  // 会连带才在改之前拍整库快照，连带删除整张送货单也用这一份；只改备注、数量这些不碰单据的不拍（一年量的库要拷一两秒）。
  const checkEdit = flow.orderEditGuard(store, before, 'maintenance');
  const plan = flow.planOrderEdit(store, before, input);
  const snapshot = plan.touchesDocuments ? lifecycleForSales.takeSnapshot(store, 'order-maintenance-edit') : undefined;
  return inSavepoint(store.db, () => {
    if (snapshot) plan.apply(actor, snapshot);
    carryProducts(store, before, input, actor, true);
    // 前面的连带操作可能已经改变这张订单的版本。
    const current = sales(store).order(id, true) ?? notFound(ORDER_NOT_FOUND);
    const updated = writeOrder(store, input, { id, version: current.version, includeArchived: true, checkEdit });
    // 由单据流转核对连带结果并重算受影响订单的进度。
    flow.finishOrderEdit(store, before, updated, actor);
    return requireTrackedOrder(store, id, true);
  });
}

/** 整张保存与状态动作共用：有单据关联时按实际进度重算。 */
export function saveOrderWithProgress(store: Store, input: OrderInput, edit?: OrderEdit) {
  const flow = requireOrderHooks();
  return inSavepoint(store.db, () => {
    const saved = edit ? updateOrder(store, input, edit, flow) : writeOrder(store, input);
    return flow.refreshSavedOrder(store, saved.id)
      ? requireTrackedOrder(store, saved.id, true)
      : trackOrders(store, [saved])[0];
  });
}

function updateOrder(store: Store, input: OrderInput, edit: OrderEdit, flow: FlowSalesHooks) {
  const { id, version, includeArchived, actor } = edit;
  const previous = sales(store).order(id, includeArchived) ?? notFound(ORDER_NOT_FOUND);
  carryProducts(store, previous, input, actor, includeArchived);
  const checkEdit = flow.orderEditGuard(store, previous, 'normal');
  return writeOrder(store, input, { id, version, includeArchived, checkEdit });
}

/** 订单换客户时，跟着订单改归新客户的每个产品都留修改历史。 */
function carryProducts(store: Store, before: Order, input: OrderInput, actor?: Actor, includeArchived?: boolean) {
  const moved = carryOrderProducts(store, before, input, includeArchived);
  if (!actor) return;
  for (const { before: from, after } of moved)
    audit(store, actor, {
      action: 'update',
      entity: 'products',
      id: after.id,
      document: {
        before: from,
        after,
        reason: '订单 ' + before.number + ' 换了客户，这个产品只在这张订单里下过单，所属客户跟着改',
        trigger: { action: 'update', entity: 'orders', id: before.id, number: before.number },
      },
    });
}
