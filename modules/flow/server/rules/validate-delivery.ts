import { salesForFlow } from '../../../sales/server/index.js';
import type { Actor, Store } from '../../../core/server/index.js';
import { canEnterSuperMode, requireSuperModeFor } from '../../../core/server/index.js';
import { quantityUnits, quantityString } from '../../../core/shared/index.js';
import { salesSharedForFlow, effectiveOrder, type Order } from '../../../sales/shared/index.js';
import { flowSharedForOverview, type FlowDocView, type FlowDocument } from '../../shared/index.js';
import { deliverySites } from '../../shared/delivery-plan.js';
import { fail, type DeliveryLine, type LineCheck } from '../documents/base.js';
import { completeDeliveryLine } from './delivery-line-facts.js';
import { shippedUnits } from '../documents/shipped.js';
/*
 * 送货单的校验（validate.ts 的 validateFlow 按种类分派过来）：客户、订单明细、成品和订单的产品、规格、超订单发货。
 */

type Delivery = FlowDocument<'delivery'>;
type OrderLine = Order['lines'][number];

/** 这一行发的订单和订单明细：同一客户、正常已确认的订单（本机管理员不卡订单状态） */
function orderLineOf(ctx: LineCheck<DeliveryLine>, v: Delivery, l: DeliveryLine): { order: Order; line: OrderLine } {
  const { flow, maintenance } = ctx;
  const order = salesForFlow.records(flow.store).order(l.orderId, maintenance),
    line = order?.lines.find((x) => x.id === l.orderLineId);
  if (!order || order.customerId !== v.customerId || !line || (!maintenance && !effectiveOrder(order)))
    return fail('请选择同一客户正常已确认订单的有效产品明细。');
  return { order, line };
}

/** 一行送货：成品对得上订单明细的产品和规格，超订单发货按规矩办，记出库变化、补全明细 */
function checkLine(ctx: LineCheck<DeliveryLine>, v: Delivery, l: DeliveryLine) {
  const { flow, actor, skipRemaining, item, change, warnings, lines } = ctx;
  const target = orderLineOf(ctx, v, l),
    { order: o, line: ol } = target;
  // 订单明细和成品的单位都只有“只”（数据库约束），只需对产品
  const it = item(l.stockId, 'finished');
  if (it.productId !== ol.productId) fail('成品库存的产品与订单明细不一致，请重新选择成品。');
  // 成品库存的规格说明就是产品现在的规格（跟着产品改），对不上只可能是订单明细还写着旧规格：让人核对订单。
  // 产品尺寸没填全的不比（规则见 specificationMismatch，页面排送货同一个判断）
  if (flowSharedForOverview.specificationMismatch(it, ol)) fail('订单 ' + o.number + ' 的“' + ol.productName + '”' + flowSharedForOverview.specificationMismatchText(it, ol) + '。');
  const qty = quantityUnits(l.quantity);
  if (!skipRemaining) {
    const over = checkOverdelivery(actor, v, { order: o, line: ol, quantity: qty, shipped: shippedUnits(flow.store.db, l.orderLineId) });
    if (over) warnings.push(over);
  }
  change(it, -qty, '客户发货', undefined, o.id);
  lines.push(completeDeliveryLine(l, target, salesForFlow.records(flow.store).product(ol.productId, true), it));
}

/** 送货单：客户、订单明细、成品对应的产品和规格、超订单发货（要超级管理员模式并写原因） */
function deliveryCustomer(store: Store, id: number, includeArchived: boolean) {
  return salesForFlow.records(store).customer(id, includeArchived) ?? fail('客户不存在或已归档。');
}

/** 保存待送货单、换客户时取当前档案的厂区资料。 */
export function deliveryDestination(store: Store, input: Pick<Delivery, 'customerId' | 'siteId'>, includeArchived: boolean) {
  const { sites } = deliveryCustomer(store, input.customerId, includeArchived);
  if (input.siteId === null) return deliverySites.snapshot(salesSharedForFlow.defaultCustomerSite(sites));
  const site = sites.find((s) => s.id === input.siteId) ?? fail('所选收货厂区不属于这个客户。', 400);
  return deliverySites.snapshot(site);
}

/**
 * 保存送货单（新建或改）时写进单据的收货信息：照 deliveryDestination 按所选厂区取。唯一的例外：原单没挂厂区、
 * 有手填的收货信息，这次客户没换、也没选厂区，就留着原单那份（deliverySites.keptFor，编辑窗显示用同一个判断）。
 */
export function savedDestination(store: Store, input: Pick<Delivery, 'customerId' | 'siteId'>, before: FlowDocView | null, includeArchived: boolean) {
  return deliverySites.keptFor(before?.kind === 'delivery' ? before : null, input) ?? deliveryDestination(store, input, includeArchived);
}

export function checkDelivery(ctx: LineCheck<DeliveryLine>, v: Delivery) {
  deliveryCustomer(ctx.flow.store, v.customerId, ctx.maintenance);
  const selected = new Set<number>();
  for (const l of v.lines) {
    if (selected.has(l.orderLineId)) fail('同一订单明细请合并为一条发货数量。');
    selected.add(l.orderLineId);
    checkLine(ctx, v, l);
  }
}

/** 一行送货对一条订单明细：order、line 是订单和明细，quantity 是本次数量、shipped 是别的有效送货单已发的（都是千分整数） */
type DeliveryLineCheck = {
  order: { number: string };
  line: { productName?: string; quantity: number; unit?: string };
  quantity: number;
  shipped: number;
};
/**
 * 超订单发货：这一行发完（已发 + 本次）超过订购数时，没勾“超订单数量发货”按同一句话拒，
 * 勾了要超级管理员模式（进不了模式的账号直接说没有权限）并写原因；返回要加的提示，没超是 null。
 * 新送货单核对和更正送货单（delivery-correction-plan.ts，只查数量变多的行）共用这一处。
 * 订购数按千分整数换算（quantityUnits），不用浮点乘 1000：带三位小数的数量乘出来会差一点点，被误判成超发
 */
export function checkOverdelivery(actor: Actor, v: { allowOverdelivery?: boolean; overdeliveryReason?: string }, c: DeliveryLineCheck) {
  const { order: o, line: ol, quantity: qty, shipped } = c,
    ordered = quantityUnits(String(ol.quantity));
  if (qty + shipped <= ordered) return null;
  // 超了先说超了多少；确实要多发得在送货单里申请超订单发货
  if (!v.allowOverdelivery)
    fail(
      '本次发货超过订单剩余数量（订单 ' + o.number + ' 的“' + ol.productName + '”还能发 ' +
        quantityString(Math.max(0, ordered - shipped)) + ' ' + ol.unit + '，本次 ' +
        quantityString(qty) + ' ' + ol.unit + '）。' +
        (canEnterSuperMode(actor)
          ? '确实要多发，在送货单的“超订单数量发货（特殊情况）”里勾选并写明原因，要超级管理员模式。'
          : '确实要多发，要超级管理员账号来办。'),
      409,
    );
  requireSuperModeFor(actor, '超订单数量发货');
  if (!v.overdeliveryReason) fail('超订单数量发货要写明原因。');
  return o.number + '超订单数量发货：' + ol.productName;
}
