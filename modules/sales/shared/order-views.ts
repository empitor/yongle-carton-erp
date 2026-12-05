import { monthsBefore, today } from '../../core/shared/index.js';
import { closedOrder } from './domain.js';

/** 订单列表的范围：全部（current）、待处理（pending）、历史（history） */
export const orderViews = ['current', 'pending', 'history'] as const;
export type OrderView = (typeof orderViews)[number];
/** 已结束的订单下单早于这天才进历史（两个月前；订单列表在库里圈、经营概况的历史张数也用它） */
export const historyBefore = (date: string) => monthsBefore(date, 2);
export function orderInView(
  order: { orderDate: string; status: string },
  query: {
    view?: OrderView;
    start?: string;
    end?: string;
    retainPending?: boolean;
  },
  date = today(),
) {
  const closed = closedOrder(order);
  if (query.view === 'history' && !(closed && order.orderDate < historyBefore(date)))
    return false;
  if (query.view === 'pending' && closed) return false;
  if (query.end && order.orderDate > query.end) return false;
  return (
    !query.start ||
    order.orderDate >= query.start ||
    (query.view === 'current' && !!query.retainPending && !closed)
  );
}
