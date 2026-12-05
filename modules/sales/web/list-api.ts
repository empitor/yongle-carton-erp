import { salesForDataManagement, type RecordsApi } from '../shared/index.js';
import { call } from '../../core/web/index';

const records = call<RecordsApi>();

/** 列表的查询参数（照服务端的 zod 规则，modules/sales/shared/record-queries.ts） */
export type CustomerListQuery = NonNullable<RecordsApi['GET /customers?withMetrics=1']['query']>;
export type ProductListQuery = NonNullable<RecordsApi['GET /products?withMetrics=1']['query']>;
export type OrderListQuery = NonNullable<RecordsApi['GET /orders?withMetrics=1']['query']>;
/** 客户、产品详情里的相关订单：按客户或按产品 */
export type OrdersWhere = { customerId: number } | { productId: number };

/** 今日页“待确认订单”：按交期排的前 size 张 */
export function loadPendingConfirm(size: number) {
  const [status] = salesForDataManagement.statuses;
  return records('GET /orders?withMetrics=1', { query: { status, page: 1, pageSize: size, sort: 'due' } });
}

/** 按单号找这个客户的订单（下拉里找已发完的，补送用；品名也搜得到）：服务端只回最近的 limit 张 */
export function findOrders(o: { customerId: number; q: string; limit: number }) {
  return records('GET /orders?withMetrics=1', {
    query: { customerId: o.customerId, q: o.q, page: 1, pageSize: o.limit, sort: 'recent' },
  }).then((r) => r.rows);
}

/** 客户、产品详情里的相关订单（不分页，按条件筛） */
export const loadOrdersWhere = (query: OrdersWhere) => records('GET /orders', { query });
/** 客户详情里属于这个客户的产品（不分页） */
export const loadCustomerProducts = (customerId: number) => records('GET /products', { query: { customerId } });

/** 订单、客户、产品、归档页的列表（查询参数由 record-filters.ts 的 recordListQueries 拼好） */
export const loadCustomers = (query: CustomerListQuery) => records('GET /customers?withMetrics=1', { query });
export const loadProducts = (query: ProductListQuery) => records('GET /products?withMetrics=1', { query });
export const loadOrders = (query: OrderListQuery) => records('GET /orders?withMetrics=1', { query });
