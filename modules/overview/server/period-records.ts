import { salesForOverview } from '../../sales/server/index.js';
import { orderQuerySchema } from '../../sales/shared/index.js';
import type { Store } from '../../core/server/index.js';
import { operationsForOverview } from '../../operations/server/index.js';

/*
 * 经营概况、助手的经营概况要组装的订单和采购单：只组装这段时间的和实时数要看的那几张，不把全部记录读出来再筛。
 * 归档只是把办完的收起来，这段时间的统计照算已归档的（按下单、采购日期在 SQL 里圈编号）；
 * 实时的待办、逾期、历史订单数直接在 SQL 里数（salesForOverview.openOrderCounts），实时的待到货只组装可能还没到齐的采购单。
 */

/** 日期范围（YYYY-MM-DD，两头都含；不写是不限） */
export type DateRange = { start?: string; end?: string };

/** 订单：按订单的筛选条件（含日期起止）筛好的这段时间的订单，带这段时间里已归档的，已跟踪发货；另交出读过的订单归档编号 */
export function periodOrders(store: Store, query: Record<string, unknown>) {
  return salesForOverview.periodOrders(store, orderQuerySchema.parse(query));
}

/** 采购单：current 是没归档的、这段时间下单的和可能还没到齐的，archived 是这段时间里已归档的 */
export function periodPurchases(store: Store, range: DateRange) {
  const views = operationsForOverview.stock(store).views,
    ids = operationsForOverview.periodPurchaseIds(store, range);
  return { current: views.purchases(false, ids.current), archived: views.purchases(true, ids.archived) };
}
