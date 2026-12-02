import { sales, salesReads, trackOrders } from '../../sales/server/index.js';
import type { Store } from '../../core/server/index.js';
import { operationsReads, OperationsService } from '../../operations/server/index.js';

/*
 * 按日期统计时要算上的已归档记录（今日页“本月接单”、经营概况、助手的经营概况）：归档只是把办完的收起来，
 * 这段时间的统计照算；已归档的会越积越多，所以先按下单（采购）日期在 SQL 里圈出这段时间的编号，再按编号批量组装，
 * 不把全部历史读出来再筛。没归档的照旧整批读（实时的待办、待到货要用全部没归档的）。
 */

/** 日期范围（YYYY-MM-DD，两头都含；不写是不限） */
export type DateRange = { start?: string; end?: string };

/** 订单：current 是全部没归档的，archived 是这段时间里已归档的 */
export function periodOrders(store: Store, range: DateRange) {
  const current = sales(store).orders();
  const archived = sales(store).ordersByIds(salesReads.archivedOrderIds(store, range), true);
  const tracked = trackOrders(store, [...current, ...archived]);
  return { current: tracked.slice(0, current.length), archived: tracked.slice(current.length) };
}

/** 采购单：current 是全部没归档的，archived 是这段时间里已归档的 */
export function periodPurchases(store: Store, range: DateRange) {
  const views = new OperationsService(store).views;
  return { current: views.purchases(), archived: views.purchases(true, operationsReads.archivedPurchaseIds(store, range)) };
}
