import type { SQLInputValue } from 'node:sqlite';
import { z } from 'zod';
import { monthsBefore } from '../../core/shared/index.js';
import { many, one, type Store } from '../../core/server/index.js';
import { rows } from '../schema/rows.js';
import { closedOrder, deliverableOrder, orderDisplayStatus, statuses } from '../shared/domain.js';
import { shippingProgresses } from '../shared/fulfillment.js';
import type { orderQuerySchema } from '../shared/index.js';
import { orderKeywordIds } from './order-keyword.js';
import { assertOrderRange } from './read-lookups.js';

/*
 * 订单列表在库里圈编号（record-lists.ts 的 orderList 用）：筛选、页头统计、这一页的编号都是 SQL，只组装这一页。
 * 条件和 modules/sales/shared/order-filter.ts 的 orderMatches 一一对应，状态的取值由那边的判断推出来，关键字见 order-keyword.ts；
 * 两边一致由 modules/sales/tests/order-list-sql.test.ts 拿同一批订单比对。
 * 显示状态要看发货进度的（还在送的订单会显示成“部分发货”），SQL 只圈候选（exact 为 false），由调用方组装后再按 orderMatches 核对。
 */

type OrderQuery = z.output<typeof orderQuerySchema>;

const closedStatuses = JSON.stringify(statuses.filter((status) => closedOrder({ status })));
const deliverableStatuses = JSON.stringify(statuses.filter((status) => deliverableOrder({ status })));
/** 显示状态随发货进度变的（库里存的状态） */
const progressDependent = (status: string) =>
  new Set(shippingProgresses.map((p) => orderDisplayStatus({ status, shippingProgress: p }))).size > 1;
/** 会显示成这个状态的订单库里存的状态 */
const storedStatusesFor = (display: string) =>
  statuses.filter((status) => shippingProgresses.some((p) => orderDisplayStatus({ status, shippingProgress: p }) === display));

/**
 * 带不带、只看已归档的（totalRecords 数它）。参数：?1 带已归档的，?2 已归档的编号，?3 只看已归档的
 */
const SCOPE = `(?1 OR o.id NOT IN (SELECT value FROM json_each(?2)))
  AND (NOT ?3 OR o.id IN (SELECT value FROM json_each(?2)))`;
/**
 * 筛选条件，没给的那一项参数是空（开关是 0）。参数：?4 客户，?5 产品，?6 历史、?7 历史的下单日期上限，?8 待处理，
 * ?9 已结束的状态，?10 下单日期止、?11 起、?12 起之前没办完的也留着，?13 显示状态对应的库里状态，?14 关键字找到的编号
 */
const FILTER = `(?4 IS NULL OR o.customer_id=?4)
  AND (?5 IS NULL OR EXISTS(SELECT 1 FROM order_lines l WHERE l.order_id=o.id AND l.product_id=?5))
  AND (NOT ?6 OR (o.status IN (SELECT value FROM json_each(?9)) AND o.order_date<?7))
  AND (NOT ?8 OR o.status NOT IN (SELECT value FROM json_each(?9)))
  AND (?10 IS NULL OR o.order_date<=?10)
  AND (?11 IS NULL OR o.order_date>=?11 OR (?12 AND o.status NOT IN (SELECT value FROM json_each(?9))))
  AND (?13 IS NULL OR o.status IN (SELECT value FROM json_each(?13)))
  AND (?14 IS NULL OR o.id IN (SELECT value FROM json_each(?14)))`;

/** 范围（orderInView：已结束的才进历史，待处理不含已结束的，“全部”里可以留着没办完的）和别的条件，按 FILTER 的参数排好 */
function filterParams(store: Store, f: OrderQuery, date: string): SQLInputValue[] {
  return [
    f.customerId ?? null,
    f.productId ?? null,
    Number(f.view === 'history'),
    monthsBefore(date, 2),
    Number(f.view === 'pending'),
    closedStatuses,
    f.end ?? null,
    f.start ?? null,
    Number(f.view === 'current' && f.retainPending === '1'),
    f.status ? JSON.stringify(storedStatusesFor(f.status)) : null,
    // 关键字先找一遍记下编号，统计和取这一页都用它，不用各找一遍
    f.q ? JSON.stringify(orderKeywordIds(store.db, f.q)) : null,
  ];
}

/** 订单列表要圈的：params 是 SCOPE、FILTER 的参数（?1～?14） */
export function orderSelection(store: Store, f: OrderQuery, includeArchived: boolean, date: string) {
  assertOrderRange(f);
  const archivedIds = store.archivedIds('orders');
  const scope = [Number(includeArchived), JSON.stringify([...archivedIds]), Number(f.archived === '1')];
  return {
    db: store.db,
    archivedIds,
    params: [...scope, ...filterParams(store, f, date)],
    exact: !f.status || !storedStatusesFor(f.status).some(progressDependent),
  };
}
type OrderSelection = ReturnType<typeof orderSelection>;

const statsRow = z.object({ scoped: z.number(), total: z.number(), pending: z.number(), overdue: z.number() });
/**
 * 页头统计（orderMetrics 的三个数）和范围内的订单数，一句 SQL（?15 今天，?16 还能送的状态）；
 * 只在 exact 时用 total、pending、overdue
 */
export function orderListStats(s: OrderSelection, date: string) {
  const stats = one(
    s.db,
    statsRow,
    `SELECT COUNT(*) AS scoped,COALESCE(SUM(m),0) AS total,COALESCE(SUM(m*d),0) AS pending,
      COALESCE(SUM(m*d*(delivery_date<?15)),0) AS overdue
      FROM (SELECT (${FILTER}) AS m,(o.status IN (SELECT value FROM json_each(?16))) AS d,o.delivery_date
        FROM orders o WHERE ${SCOPE})`,
    ...s.params, date, deliverableStatuses,
  );
  if (!stats) throw new Error('订单统计没有返回行');
  return stats;
}

type ListSort = 'none' | 'recent' | 'oldest' | 'due';
/** 和 compareRecords（modules/core/shared/record-sort.ts）同一个顺序；不给排法按下单日期、编号倒排（订单视图的顺序） */
const orderBy = (sort: ListSort) =>
  sort === 'recent'
    ? 'o.id DESC'
    : sort === 'oldest'
      ? 'o.id'
      : sort === 'due'
        ? 'o.delivery_date,o.id DESC'
        : 'o.order_date DESC,o.id DESC';
const idRow = rows.orders.pick({ id: true });

/** 合条件的订单编号，按 sort 排；给了 limit 只取这一段（?15 条数，?16 跳过几条） */
export function orderListIds(s: OrderSelection, sort: ListSort, limit?: { size: number; offset: number }) {
  return many(
    s.db, idRow,
    `SELECT o.id FROM orders o WHERE ${SCOPE} AND ${FILTER}
      ORDER BY ${orderBy(sort)}${limit ? ' LIMIT ?15 OFFSET ?16' : ''}`,
    ...s.params, ...(limit ? [limit.size, limit.offset] : []),
  ).map((r) => r.id);
}

const sortRow = rows.orders.pick({ id: true, number: true, delivery_date: true });
/** 按单号排（中文规则）要在 JS 里排：读出合条件的编号、单号、交期，交给 pageRows */
export function orderSortKeys(s: OrderSelection) {
  return many(
    s.db, sortRow,
    `SELECT o.id,o.number,o.delivery_date FROM orders o WHERE ${SCOPE} AND ${FILTER} ORDER BY ${orderBy('none')}`,
    ...s.params,
  );
}
