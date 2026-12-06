import { monthsBefore, today } from '../../core/shared/index.js';
import { closedOrder, orderDisplayStatus, type displayOrderStatuses } from '../shared/domain.js';
import { shippingProgresses } from '../shared/fulfillment.js';
import { orderViews, type OrderView } from '../shared/order-views.js';
import type { Order, TrackedOrder } from '../shared/order-view.js';

/*
 * 页面订单列表和经营概况经 modules/sales/server/record-lists.ts 筛选；助手查订单（records.search、records.summarize）也用这里的判断。
 * 都调这一份。状态只认页面上看到的叫法（displayOrderStatuses，“部分发货”由发货进度派生），不认别的说法。
 * 订单列表在库里按同样的条件圈编号（modules/sales/server/order-list.ts、order-keyword.ts）：改这里的条件要一起改那边，
 * modules/sales/tests/order-list-sql.test.ts 拿同一批订单比对两边。
 */

/** 订单状态的筛选值：页面上看到的叫法 */
type OrderStatusFilter = (typeof displayOrderStatuses)[number];
/** 订单列表的范围：全部 / 待处理 / 历史，下单日期起止，历史里是否留着没办完的 */
type OrderRange = { view?: OrderView; start?: string; end?: string; retainPending?: boolean };
/** 订单的筛选条件 */
type OrderFilter = OrderRange & { customerId?: number; productId?: number; status?: OrderStatusFilter; q?: string };

/** 订单的显示状态是不是这个（没给状态就都算） */
export const orderStatusMatches = (order: Pick<TrackedOrder, 'status' | 'shippingProgress'>, status: string | undefined) =>
  !status || orderDisplayStatus(order) === status;

/** 已结束的订单下单早于这天才进历史（两个月前；订单列表在库里圈、经营概况的历史张数也用它） */
export const historyBefore = (date: string) => monthsBefore(date, 2);

/** 订单的视图规则：已结束的才进历史（下单早于两个月前），待处理不含已结束的，“全部”里可以留着没办完的 */
export function orderInView(order: { orderDate: string; status: string }, query: OrderRange, date = today()) {
  const closed = closedOrder(order);
  if (query.view === 'history' && !(closed && order.orderDate < historyBefore(date))) return false;
  if (query.view === 'pending' && closed) return false;
  if (query.end && order.orderDate > query.end) return false;
  return !query.start || order.orderDate >= query.start || (query.view === 'current' && !!query.retainPending && !closed);
}

/** 订单在不在这个范围里（按订单自己的视图规则：已结束的才进历史，待处理不含已结束的） */
export const orderInRange = (order: Pick<Order, 'orderDate' | 'status'>, range: OrderRange) => orderInView(order, range);

/** 按单号、客户名、明细里的品名找 */
const orderText = (order: Order) => [order.number, order.customerName, ...order.lines.map((l) => l.productName)].join(' ').toLowerCase();

/** 订单合不合筛选条件：客户、产品、范围、状态、关键字 */
export function orderMatches(order: TrackedOrder, f: OrderFilter) {
  return (
    (!f.customerId || order.customerId === f.customerId) &&
    (!f.productId || order.lines.some((l) => l.productId === f.productId)) &&
    orderInRange(order, f) &&
    orderStatusMatches(order, f.status) &&
    (!f.q || orderText(order).includes(f.q.toLowerCase()))
  );
}

/** 交给数据管理的订单筛选（插座 salesForAdmin）：发货进度、范围的取值和上面两个判断，和订单列表同一份 */
export const orderFilterForAdmin = { shippingProgresses, orderViews, orderStatusMatches, orderInRange };
