import { rows } from '../schema/rows.js';
import { count, many, registries, type Store } from '../../core/server/index.js';
import { supplierNames } from './ledger/read-parties.js';

function purchaseNumbers(store: Store, ids: readonly number[]) {
  const found = many(
    store.db,
    rows.purchases.pick({ id: true, number: true }),
    'SELECT id,number FROM purchases WHERE id IN (SELECT value FROM json_each(?))',
    JSON.stringify(ids),
  );
  return new Map(found.map(({ id, number }) => [id, { name: number }]));
}

function stockNames(store: Store, ids: readonly number[]) {
  const found = many(
    store.db,
    rows.stock_items.pick({ id: true, name: true, unit: true }),
    'SELECT id,name,unit FROM stock_items WHERE id IN (SELECT value FROM json_each(?))',
    JSON.stringify(ids),
  );
  return new Map(found.map(({ id, name, unit }) => [id, { name, unit }]));
}

registries.autoIds.register('采购库存', 'purchases', (db) => count(db, 'SELECT COALESCE(MAX(rowid),0) FROM purchases'));

registries.operationLabels.register('采购库存', {
  actions: [
    ['*', /^\/order-batches\/[^/]+\/schedule$/, '排日期'],
    ['POST', /^\/warehouse\/items\/[^/]+\/move$/, '出入库'],
    ['POST', /^\/order-batches\/draft$/, '准备订货单'],
  ],
  resources: [
    ['/suppliers', '供应商'], ['/purchases', '采购单'], ['/warehouse/movements', '库存流水'],
    ['/warehouse', '库存品'], ['/stock_items', '库存品'], ['/order-batches', '订货单'],
  ],
});

registries.auditHistory.register('采购库存', {
  suppliers: (store, ids) => new Map([...supplierNames(store.db, ids)].map(([id, name]) => [id, { name }])),
  purchases: purchaseNumbers,
  stock_items: stockNames,
});
