import { rows } from '../schema/rows.js';
import type { DatabaseSync, SQLOutputValue } from 'node:sqlite';
import { z } from 'zod';
import { orderMatches, uncountedOrderStatuses, type Order, type orderQuerySchema, type TrackedOrder } from '../shared/index.js';
import { shippedOrderStatus } from '../shared/domain.js';
import { looseKey, nameKey } from '../../core/shared/index.js';
import { archivedIdsIn, InputError, many, type DeletionGraph, type Store } from '../../core/server/index.js';
import { orderViews } from './orders.js';
import { orderedProductIds } from './products.js';

const orderHead = rows.orders.pick({
  id: true, number: true, order_date: true, customer_name: true, total_cents: true, status: true,
});
const orderCustomer = rows.orders.pick({ id: true, customer_id: true });
const customerOption = rows.customers.pick({ id: true, name: true });
const matchedName = customerOption.pick({ name: true }).extend({ i: z.number() });

function ordersBetween(db: DatabaseSync, from: string, to: string) {
  return many(
    db, orderHead,
    `SELECT id,number,order_date,customer_name,total_cents,status FROM orders
      WHERE order_date BETWEEN ? AND ? AND status NOT IN (SELECT value FROM json_each(?)) ORDER BY id`,
    from, to, JSON.stringify(uncountedOrderStatuses),
  );
}

function customerNames<K extends number | string>(db: DatabaseSync, ids: readonly K[]): Map<K, string> {
  const names = new Map<K, string>();
  if (!ids.length) return names;
  // 整数主键按 SQLite 的比较规则查，按数组位置保留调用方原来的键。
  const found = many(db, matchedName, 'SELECT j.key AS i,c.name FROM json_each(?) j JOIN customers c ON c.id=j.value', JSON.stringify(ids));
  for (const { i, name } of found) names.set(ids[i], name);
  return names;
}

function customerOptions(db: DatabaseSync) {
  return many(
    db, customerOption,
    'SELECT id,name FROM customers WHERE id NOT IN (SELECT value FROM json_each(?)) ORDER BY id DESC',
    JSON.stringify([...archivedIdsIn(db, 'customers')]),
  );
}

function orderCustomers(db: DatabaseSync, ids: readonly number[]): Map<number, number | null> {
  if (!ids.length) return new Map();
  const found = many(
    db, orderCustomer,
    'SELECT id,customer_id FROM orders WHERE id IN (SELECT value FROM json_each(?))',
    JSON.stringify(ids),
  );
  return new Map(found.map((row) => [row.id, row.customer_id]));
}

/** 订单的下单日期起止：开始不能晚于结束（订单列表在库里圈和按已读出的筛都先查它） */
export function assertOrderRange(f: { start?: string; end?: string }) {
  if (f.start && f.end && f.start > f.end) throw new InputError('开始日期不能晚于结束日期');
}

/** 订单列表和经营概况按同一套条件筛选已读出的订单。 */
function filterOrders<T extends TrackedOrder>(f: z.output<typeof orderQuerySchema>, rows: T[]): T[] {
  assertOrderRange(f);
  const filter = { ...f, retainPending: f.retainPending === '1' };
  return rows.filter((o) => orderMatches(o, filter));
}

type DateRange = { start?: string; end?: string };
type OrderSelection = { customerId?: number; productIds?: readonly number[] };
type CustomerRef = { mode: 'existing'; id: number } | { mode: 'new'; name: string };
type OrderKeys = { externalPurchaseOrder?: string | null; orderDate?: string | null; deliveryDate?: string | null };

const idRow = rows.orders.pick({ id: true });
const orderNumber = rows.orders.pick({ id: true, number: true });
const productOwner = rows.products.pick({ id: true, customer_id: true });
const orderLine = rows.order_lines.pick({ id: true, order_id: true, product_id: true, quantity: true });

function archivedOrderIds(store: Store, range: DateRange): number[] {
  const start = range.start ?? null, end = range.end ?? null;
  return many(
    store.db, idRow,
    `SELECT id FROM orders WHERE id IN (SELECT value FROM json_each(?))
      AND (? IS NULL OR order_date>=?) AND (? IS NULL OR order_date<=?)`,
    JSON.stringify([...store.archivedIds('orders')]), start, start, end, end,
  ).map((r) => r.id);
}

/** 送不了的订单状态：不算数的（待确认、已取消）和已发货的，和 deliverableOrder 同一口径 */
const undeliverableStatuses = JSON.stringify([...uncountedOrderStatuses, shippedOrderStatus]);
/** 今日页要读的订单编号：没归档、还能送的（进行中），和 from 起下单的（归档的也算，本月接单要算）；在 SQL 里圈，不读全部订单 */
function todayOrderIds(store: Store, from: string): number[] {
  return many(
    store.db, idRow,
    `SELECT id FROM orders WHERE order_date>=?
      OR (status NOT IN (SELECT value FROM json_each(?)) AND id NOT IN (SELECT value FROM json_each(?)))`,
    from, undeliverableStatuses, JSON.stringify([...store.archivedIds('orders')]),
  ).map((r) => r.id);
}

function orderIdsFor(store: Store, { customerId, productIds }: OrderSelection): number[] {
  if (productIds === undefined) {
    return customerId === undefined
      ? many(store.db, idRow, 'SELECT id FROM orders').map((r) => r.id)
      : many(store.db, idRow, 'SELECT id FROM orders WHERE customer_id=?', customerId).map((r) => r.id);
  }
  const ids = JSON.stringify(productIds);
  const found = customerId === undefined
    ? many(store.db, idRow, 'SELECT DISTINCT order_id AS id FROM order_lines WHERE product_id IN (SELECT value FROM json_each(?))', ids)
    : many(store.db, idRow, `SELECT DISTINCT l.order_id AS id FROM order_lines l JOIN orders o ON o.id=l.order_id
        WHERE l.product_id IN (SELECT value FROM json_each(?)) AND o.customer_id=?`, ids, customerId);
  return found.map((r) => r.id);
}

const registeredKeys = new WeakSet<DatabaseSync>();
/** 在这条连接上装客户产品订单 SQL 里用的 JS 函数：查重的比较键、名称键，按 JS 规则转小写（SQLite 的 lower 只管英文字母） */
export function withSalesFunctions(db: DatabaseSync): DatabaseSync {
  if (!registeredKeys.has(db)) {
    db.function('sales_compare_key', { deterministic: true }, (v) => v == null ? null : looseKey(String(v)));
    db.function('sales_name_key', { deterministic: true }, (v) => v == null ? null : nameKey(String(v)));
    db.function('sales_lower', { deterministic: true }, (v) => v == null ? null : String(v).toLowerCase());
    registeredKeys.add(db);
  }
  return db;
}

/** 含归档，最后仍按订单列表的顺序读回。 */
function duplicateOrderCandidates(store: Store, customer: CustomerRef, keys: OrderKeys): Order[] {
  const db = withSalesFunctions(store.db),
    external = keys.externalPurchaseOrder ? looseKey(keys.externalPurchaseOrder) : null,
    date = keys.orderDate ?? null,
    delivery = keys.deliveryDate ?? null;
  const found = customer.mode === 'existing'
    ? many(db, idRow, `SELECT id FROM orders WHERE customer_id=?
        AND ((? IS NOT NULL AND sales_compare_key(COALESCE(external_purchase_order,''))=?) OR (order_date IS ? AND delivery_date IS ?))`,
        customer.id, external, external, date, delivery)
    : many(db, idRow, `SELECT id FROM orders WHERE sales_compare_key(customer_name)=?
        AND ((? IS NOT NULL AND sales_compare_key(COALESCE(external_purchase_order,''))=?) OR (order_date IS ? AND delivery_date IS ?))`,
        looseKey(customer.name), external, external, date, delivery);
  return found.length ? orderViews(store, found.map((r) => r.id), true) : [];
}

function ordersWithPurchaseOrder(store: Store, number: string): Order[] {
  const ids = many(store.db, idRow, 'SELECT id FROM orders WHERE external_purchase_order=?', number).map((r) => r.id);
  return ids.length ? orderViews(store, ids, false) : [];
}

function historyCustomerIds(store: Store, name: string): number[] {
  return many(
    withSalesFunctions(store.db), z.object({ id: rows.orders.shape.customer_id }),
    'SELECT DISTINCT customer_id AS id FROM orders WHERE sales_name_key(customer_name)=?',
    nameKey(name),
  ).map((r) => r.id);
}

function customerPatchInput<T extends Record<string, unknown>>(merged: T, patch: object): Omit<T, 'sites'> & { sites?: T['sites'] } {
  const input = { ...merged };
  if (!Object.hasOwn(patch, 'sites')) delete input.sites;
  return input;
}

/** 单号直接取订单本身，历史和归档订单也算。 */
function orderNumbers(store: Store, ids: readonly number[]): Map<number, string> {
  if (!ids.length) return new Map();
  const found = many(store.db, orderNumber, 'SELECT id,number FROM orders WHERE id IN (SELECT value FROM json_each(?))', JSON.stringify(ids));
  return new Map(found.map((r) => [r.id, r.number]));
}

function productOwners(store: Store, ids: readonly number[]): Map<number, number | null> {
  if (!ids.length) return new Map();
  const found = many(store.db, productOwner, 'SELECT id,customer_id FROM products WHERE id IN (SELECT value FROM json_each(?))', JSON.stringify(ids));
  return new Map(found.map((r) => [r.id, r.customer_id]));
}

function productIdsForCustomer(store: Store, customerId: number): number[] {
  return many(store.db, idRow, 'SELECT id FROM products WHERE customer_id=?', customerId).map((r) => r.id);
}

function orderLinesByIds(store: Store, ids: readonly number[]) {
  if (!ids.length) return [];
  return many(store.db, orderLine, 'SELECT id,order_id,product_id,quantity FROM order_lines WHERE id IN (SELECT value FROM json_each(?))', JSON.stringify(ids));
}

function versionsFor(store: Store, table: 'customers' | 'orders' | 'products', ids: readonly number[]) {
  const version = rows.orders.pick({ id: true, version: true });
  if (!ids.length) return [];
  const idsJson = JSON.stringify(ids);
  switch (table) {
    case 'customers':
      return many(store.db, version, 'SELECT id,version FROM customers WHERE id IN (SELECT value FROM json_each(?)) ORDER BY id', idsJson);
    case 'orders':
      return many(store.db, version, 'SELECT id,version FROM orders WHERE id IN (SELECT value FROM json_each(?)) ORDER BY id', idsJson);
    case 'products':
      return many(store.db, version, 'SELECT id,version FROM products WHERE id IN (SELECT value FROM json_each(?)) ORDER BY id', idsJson);
  }
}

function namedVersions(store: Store, table: 'customers' | 'products') {
  const archived = store.archivedIds(table);
  const found = table === 'customers'
    ? many(store.db, rows.customers.pick({ id: true, version: true, name: true }), 'SELECT id,version,name FROM customers ORDER BY id')
    : many(store.db, rows.products.pick({ id: true, version: true, name: true }), 'SELECT id,version,name FROM products ORDER BY id');
  return found.map((r) => ({ ...r, archived: Number(archived.has(r.id)) }));
}

function numberedVersions(store: Store) {
  const archived = store.archivedIds('orders');
  return many(store.db, orderNumber.extend({ version: rows.orders.shape.version }), 'SELECT id,version,number FROM orders ORDER BY id')
    .map((r) => ({ ...r, archived: Number(archived.has(r.id)) }));
}

function snapshotFor(table: Parameters<typeof versionsFor>[1]) {
  return (store: Store, id: number) => [table, id, versionsFor(store, table, [id])[0]?.version, store.archived(table, id)] as const;
}

const referenceSnapshots = {
  customer: snapshotFor('customers'),
  product: snapshotFor('products'),
  order: snapshotFor('orders'),
};

const deletionIds = (graph: Pick<DeletionGraph, 'ids'>) => ({
  get customers() { return graph.ids('customers'); },
  get orders() { return graph.ids('orders'); },
  get lines() { return graph.ids('order_lines'); },
  get products() { return graph.ids('products'); },
});
const deletedSiteIds = (graph: Pick<DeletionGraph, 'ids'>) => graph.ids('customer_sites');
const orderNumberForDeletion = (graph: Pick<DeletionGraph, 'byId'>, id: SQLOutputValue) =>
  graph.byId('orders').get(id)?.number;

export const salesReads = {
  ordersBetween, customerNames, customerOptions, orderCustomers, filterOrders, archivedOrderIds, todayOrderIds, orderIdsFor,
  duplicateOrderCandidates, ordersWithPurchaseOrder, historyCustomerIds, customerPatchInput, orderNumbers,
  productOwners, productIdsForCustomer, orderedProductIds, orderLinesByIds, versionsFor, namedVersions, numberedVersions,
  referenceSnapshots, deletionIds, deletedSiteIds, orderNumberForDeletion,
};
