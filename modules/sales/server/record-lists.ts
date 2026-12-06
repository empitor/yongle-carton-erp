import { orderedCustomersByProduct } from './products.js';
import { sales } from './records.js';
import { trackOrders } from './tracked-orders.js';
import { salesReads } from './read-lookups.js';
import { z } from 'zod';
import { clampPage, pageRows, parsePaging, type Store } from '../../core/server/index.js';
import { today } from '../../core/shared/index.js';
import { orderListIds, orderListStats, orderSelection, orderSortKeys } from './order-list.js';
import { customerQuerySchema, salesForOperations, matchesProduct, orderMetrics, orderQuerySchema, productIncomplete, productMetrics, productQuerySchema } from '../shared/index.js';
import { shippingProgresses } from '../shared/fulfillment.js';
import { orderViews } from '../shared/order-views.js';
import { orderInRange, orderStatusMatches } from '../shared/order-filter.js';

/*
 * 客户、产品、订单列表的读取：按请求参数筛选、分页、算统计。
 * 只读，参数是请求的 query，按 modules/sales/shared/record-queries.ts 的规则校验；带不带已归档的由调用方按权限判断好传进来。
 */

/** 订单按发货进度、范围、状态筛的取值和判断，和订单列表同一份（数据管理给助手查记录经插座 salesForAdmin 用） */
export const orderFilterRules = { shippingProgresses, orderViews, orderStatusMatches, orderInRange };

/** 请求的查询参数（express 给的总是对象）：各字段再按列表的规则校验 */
export const listFields = (query: unknown) => z.record(z.string(), z.unknown()).parse(query);

/** 带上归档标记（一次批量取，不逐行查）；archived=1 只留已归档的 */
function listed<T extends { id: number }>(rows: T[], archivedIds: Set<number>, archived: '1' | 'all' | undefined) {
  return rows
    .filter((x) => archived !== '1' || archivedIds.has(x.id))
    .map((row) => ({ ...row, archived: archivedIds.has(row.id) }));
}
/**
 * 客户列表。关键字和客户页同一套（matchesOperationalRecord）；withMetrics=1 时返回 { rows, totalRecords, metrics: null }，
 * 不带时直接返回数组（下拉用）。
 */
export function customerList(store: Store, query: Record<string, unknown>, includeArchived: boolean) {
  const f = customerQuerySchema.parse(query);
  const scoped = listed(sales(store).customers(includeArchived), store.archivedIds('customers'), f.archived);
  const rows = scoped.filter((row) => salesForOperations.matchesOperationalRecord(row, f.q));
  return query.withMetrics === '1' ? { rows, totalRecords: scoped.length, metrics: null } : rows;
}

/**
 * 产品列表。关键字和产品页同一套（matchesProduct）；支持按所属客户或“没定客户”筛；
 * withMetrics=1 时再按“只看资料不全”筛、为没定客户的产品补上历史下单客户，返回 { rows, totalRecords, metrics }，
 * 不带时直接返回数组（下拉和客户详情用）。
 */
export function productList(store: Store, query: Record<string, unknown>, includeArchived: boolean) {
  const f = productQuerySchema.parse(query);
  const scoped = listed(sales(store).products(includeArchived), store.archivedIds('products'), f.archived);
  const matched = scoped.filter((row) => matchesProduct(row, f.q ?? ''));
  const byCustomer =
    f.unassigned === '1'
      ? matched.filter((row) => row.customerId == null)
      : f.customerId
        ? matched.filter((row) => row.customerId === f.customerId)
        : matched;
  if (query.withMetrics !== '1') return byCustomer;
  const rows = f.incomplete === '1' ? byCustomer.filter(productIncomplete) : byCustomer;
  const unassignedIds = rows.filter((r) => r.customerId == null).map((r) => r.id);
  const history = orderedCustomersByProduct(store, unassignedIds);
  return {
    rows: rows.map((row) => {
      const orderedCustomers = row.customerId == null ? history.get(row.id) : undefined;
      return orderedCustomers?.length ? { ...row, orderedCustomers } : row;
    }),
    totalRecords: scoped.length,
    metrics: productMetrics(byCustomer),
  };
}

/**
 * 订单列表。withMetrics=1 时分页并带统计（{ rows, filteredRecords, page…, totalRecords, metrics }），不带时直接返回数组。
 * 在库里圈出编号、算好统计，只组装要回的那些（order-list.ts）；状态筛选要看发货进度时，组装圈出的候选再按 filterOrders 核对。
 */
export function orderList(store: Store, query: Record<string, unknown>, includeArchived: boolean) {
  const f = orderQuerySchema.parse(query),
    date = today();
  const s = orderSelection(store, f, includeArchived, date);
  const assemble = (ids: number[]) => {
    const found = new Map(sales(store).ordersByIds(ids, true).map((o) => [o.id, o]));
    return listed(trackOrders(store, ids.flatMap((id) => found.get(id) ?? [])), s.archivedIds, f.archived);
  };
  const withMetrics = query.withMetrics === '1';
  if (!s.exact) {
    const rows = salesReads.filterOrders(f, assemble(orderListIds(s, 'none')));
    if (!withMetrics) return rows;
    const page = pageRows(rows, query, (row) => row.deliveryDate);
    return { ...page, totalRecords: orderListStats(s, date).scoped, metrics: orderMetrics(rows) };
  }
  if (!withMetrics) return assemble(orderListIds(s, 'none'));
  const { scoped, ...metrics } = orderListStats(s, date);
  return { ...orderPage(s, query, metrics.total, assemble), totalRecords: scoped, metrics };
}

/** 这一页（和 pageRows 同样的结果：不给页码回全部，页码超出落到最后一页）；按单号排的交给 pageRows 按中文规则排 */
function orderPage<T>(s: ReturnType<typeof orderSelection>, query: unknown, total: number, assemble: (ids: number[]) => T[]) {
  const q = parsePaging(query);
  if (!q.page) return { rows: assemble(orderListIds(s, 'none')), filteredRecords: total };
  if (q.sort === 'name') {
    const keys = pageRows(orderSortKeys(s), query, (row) => row.delivery_date);
    return { ...keys, rows: assemble(keys.rows.map((row) => row.id)) };
  }
  const page = clampPage(q.page, q.pageSize, total);
  const ids = orderListIds(s, q.sort ?? 'none', { size: q.pageSize, offset: (page - 1) * q.pageSize });
  return { rows: assemble(ids), filteredRecords: total, page, pageSize: q.pageSize };
}
