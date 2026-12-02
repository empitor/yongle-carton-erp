import { rows } from '../schema/rows.js';
import { count, many, registries, type Store } from '../../core/server/index.js';
import { salesReads } from './read-lookups.js';

function customerSiteNames(store: Store, ids: readonly number[]) {
  const found = many(
    store.db,
    rows.customer_sites.pick({ id: true, name: true }),
    'SELECT id,name FROM customer_sites WHERE id IN (SELECT value FROM json_each(?))',
    JSON.stringify(ids),
  );
  return new Map(found.map(({ id, name }) => [id, { name }]));
}

function productNames(store: Store, ids: readonly number[]) {
  const found = many(
    store.db,
    rows.products.pick({ id: true, name: true }),
    'SELECT id,name FROM products WHERE id IN (SELECT value FROM json_each(?))',
    JSON.stringify(ids),
  );
  return new Map(found.map(({ id, name }) => [id, { name }]));
}

registries.autoIds.register('客户产品订单', 'orders', (db) => count(db, 'SELECT COALESCE(MAX(rowid),0) FROM orders'));

registries.operationLabels.register('客户产品订单', {
  resources: [['/customers', '客户'], ['/products', '产品'], ['/orders', '订单'], ['/marks', '唛头']],
});

registries.auditHistory.register('客户产品订单', {
  customers: (store, ids) => new Map([...salesReads.customerNames(store.db, ids)].map(([id, name]) => [id, { name }])),
  customer_sites: customerSiteNames,
  products: productNames,
  orders: (store, ids) => new Map([...salesReads.orderNumbers(store, ids)].map(([id, name]) => [id, { name }])),
});
