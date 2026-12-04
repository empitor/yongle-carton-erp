// 客户、产品、订单和明细的删除、初始化规则，三类记录怎么读、订单什么时候不能归档（登记到删除归档），由 sales/index.ts 加载时登记。
import { deliverableOrder, type Product } from '../shared/index.js';
import { count, audit, registerRecordKinds, registerReset, registerTableDeletion, type DeletionRow, deletionOps, many, one } from '../../core/server/index.js';
import { lifecycleRegistry } from '../../lifecycle/server/index.js';
import { sales } from './records.js';

registerRecordKinds('客户产品订单', ['customers', 'products', 'orders']);

/** 删除客户置空产品归属前先记下修改前的产品，紧接着在 afterUpdate 同一事务里写修改历史审计 */
const detachedProducts = new WeakMap<DeletionRow, Product>();

const customersForDeletion = 'SELECT rowid AS __rowid,id,name,version FROM customers';
const productsForDeletion =
  'SELECT rowid AS __rowid,id,name,parent_product_id,version,customer_id FROM products';
const ordersForDeletion =
  'SELECT rowid AS __rowid,id,number,customer_id,status,version FROM orders';

registerTableDeletion({
  module: '客户产品订单',
  tables: {
    customers: {
      record: 'tracked',
      remove: (db, rowid) => db.prepare('DELETE FROM customers WHERE rowid=?').run(rowid),
      readForPlan: (db) => many(db, deletionOps.rowSchema, customersForDeletion),
      readSelected: (db, id) => one(db, deletionOps.rowSchema, customersForDeletion + ' WHERE id=?', id),
      readForAudit: (db, rowid) => one(
        db, deletionOps.rowSchema, 'SELECT rowid AS __rowid,* FROM customers WHERE rowid=?', rowid,
      ),
    },
    customer_sites: {
      remove: (db, rowid) => db.prepare('DELETE FROM customer_sites WHERE rowid=?').run(rowid),
      readForPlan: (db) => many(db, deletionOps.rowSchema, 'SELECT rowid AS __rowid,id,customer_id,name FROM customer_sites'),
    },
    products: {
      record: 'tracked',
      update(db, rowid, values) {
        switch (deletionOps.patchFields(values)) {
          case 'customer_id':
            return db.prepare(
              'UPDATE products SET customer_id=?,version=version+1 WHERE rowid=?',
            ).run(values.customer_id, rowid);
          case 'parent_product_id':
            return db.prepare(
              'UPDATE products SET parent_product_id=?,version=version+1 WHERE rowid=?',
            ).run(values.parent_product_id, rowid);
          case 'customer_id,parent_product_id':
            return db.prepare(
              'UPDATE products SET customer_id=?,parent_product_id=?,version=version+1 WHERE rowid=?',
            ).run(values.customer_id, values.parent_product_id, rowid);
          default: return undefined;
        }
      },
      remove: (db, rowid) => db.prepare('DELETE FROM products WHERE rowid=?').run(rowid),
      readForPlan: (db) => many(db, deletionOps.rowSchema, productsForDeletion),
      readSelected: (db, id) => one(db, deletionOps.rowSchema, productsForDeletion + ' WHERE id=?', id),
      readForAudit: (db, rowid) => one(
        db, deletionOps.rowSchema, 'SELECT rowid AS __rowid,* FROM products WHERE rowid=?', rowid,
      ),
    },
    orders: {
      record: 'requires-hook',
      remove: (db, rowid) => db.prepare('DELETE FROM orders WHERE rowid=?').run(rowid),
      readForPlan: (db) => many(db, deletionOps.rowSchema, ordersForDeletion),
      readSelected: (db, id) => one(db, deletionOps.rowSchema, ordersForDeletion + ' WHERE id=?', id),
      readForAudit: (db, rowid) => one(
        db, deletionOps.rowSchema, 'SELECT rowid AS __rowid,* FROM orders WHERE rowid=?', rowid,
      ),
    },
    order_lines: {
      remove: (db, rowid) => db.prepare('DELETE FROM order_lines WHERE rowid=?').run(rowid),
      readForPlan: (db) => many(db, deletionOps.rowSchema, 'SELECT rowid AS __rowid,id,order_id,product_id,product_name FROM order_lines'),
    },
  },
  // 影响清单里订单明细叫“订单号 产品名”，规划时多读产品名
  label(table, row, g) {
    if (table === 'order_lines') {
      const order = g.byId('orders').get(row.order_id);
      return [order?.number, row.product_name].filter(Boolean).join(' ') || undefined;
    }
  },
  beforeUpdate(store, _ctx, table, row, values) {
    if (table !== 'products' || !Object.hasOwn(values, 'customer_id') || values.customer_id !== null) return;
    const before = sales(store).product(Number(row.id), true);
    if (before) detachedProducts.set(row, before);
  },
  // 附属于被删产品的别的产品（parent_product_id）和被删客户名下的产品（customer_id）：
  // 删除引擎的通用步骤会把它置空、版本号加一（删除前打开着的编辑窗保存时会提示刷新，不会把解除掉的关联又写回去）。
  // 这里把修改时间也带上；若置空了所属客户，在同一事务内补写产品的修改历史审计。
  afterUpdate(store, ctx, table, row) {
    if (table !== 'products') return;
    store.db.prepare('UPDATE products SET updated_at=? WHERE rowid=?').run(ctx.at, row.__rowid);
    const before = detachedProducts.get(row);
    if (!before) return;
    detachedProducts.delete(row);
    const after = sales(store).product(Number(row.id), true);
    if (!after) return;
    audit(store, ctx.actor, {
      action: 'update',
      entity: 'products',
      id: after.id,
      document: {
        before,
        after,
        reason: '删除客户后解除产品归属',
        trigger: { action: 'delete', entity: 'customers', id: before.customerId, name: before.customerName },
        requestId: ctx.mark.requestId,
      },
    });
  },
  planners: [
    {
      // 明细全删光的订单一起删
      phase: 'cascade',
      order: 70,
      run(g) {
        if (!g.ids('order_lines').size) return;
        let progress = false;
        const linedOrders = new Set(
          g
            .rows('order_lines')
            .filter((l) => !g.gone('order_lines', l))
            .map((l) => l.order_id),
        );
        for (const order of g.rows('orders'))
          if (!g.gone('orders', order) && !linedOrders.has(order.id)) progress = g.remove('orders', order) || progress;
        return progress;
      },
    },
  ],
});

lifecycleRegistry.registerReader('客户产品订单', 'customers', (store, include, ids) => sales(store).customers(include, ids));
lifecycleRegistry.registerReader('客户产品订单', 'products', (store, include, ids) => sales(store).products(include, ids));
lifecycleRegistry.registerReader('客户产品订单', 'orders', (store, include, ids) =>
  ids ? sales(store).ordersByIds(ids, include) : sales(store).orders(include),
);
// 还能送的（已确认、生产中、待发货）不能归档；还没确认的、发完货的、取消的可以（挂着没核对的单据由单据流转登记，先查）
lifecycleRegistry.registerArchiveBlocker({
  module: '客户产品订单',
  entity: 'orders',
  order: 20,
  check: (_store, _id, row) => (deliverableOrder(row) ? '订单还没发完货，不能归档' : null),
});

registerReset({
  module: '客户产品订单',
  priority: 50,
  tables: {
    order_lines: {
      count: (db) => count(db, 'SELECT COUNT(*) AS n FROM order_lines'),
      clear: (db) => db.exec('DELETE FROM order_lines'),
    },
    orders: {
      systemStatusRank: 30,
      count: (db) => count(db, 'SELECT COUNT(*) AS n FROM orders'),
      clear: (db) => db.exec('DELETE FROM orders'),
    },
    products: {
      systemStatusRank: 20,
      count: (db) => count(db, 'SELECT COUNT(*) AS n FROM products'),
      clear: (db) => db.exec('DELETE FROM products'),
    },
    customer_sites: {
      count: (db) => count(db, 'SELECT COUNT(*) AS n FROM customer_sites'),
      clear: (db) => db.exec('DELETE FROM customer_sites'),
    },
    customers: {
      systemStatusRank: 10,
      count: (db) => count(db, 'SELECT COUNT(*) AS n FROM customers'),
      clear: (db) => db.exec('DELETE FROM customers'),
    },
  },
});
