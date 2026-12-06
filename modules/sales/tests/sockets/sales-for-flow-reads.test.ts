// 插座 salesForFlow 的验收测试：读客户产品订单、客户名，单据核对、更正、删除要的订单明细、版本号和引用快照、删掉的厂区和要删的编号，
// 一行和整张单的进度这一组
// （插座在 modules/sales/server/sockets/sales-for-flow.ts）。只经出口拿插座值；全部是虚构数据，只用内存库。
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { salesForFlow } from '../../server/index.js';
import { actor } from '../../../../tests/support/actor-fixture.js';
import { businessBase } from '../../../../tests/support/business-base-fixture.js';
import { checkCustomerNames, checkDeletionIds, checkFulfillmentSummary, checkRecords } from './shared-reads-checks.js';

function fixture() {
  const base = businessBase(actor);
  const customer = base.customer({ name: '虚构查名客户' });
  const product = base.product({ name: '虚构查名纸箱', customerId: customer.id });
  const loose = base.product({ name: '虚构没定客户纸箱' });
  const order = base.order(customer, [base.line(product, 100)]);
  return { store: base.store, customer, product, loose, order };
}

test('几家都有的读法：客户产品订单、客户名、删除计算里的编号、整张单的进度', () => {
  checkRecords(salesForFlow.records);
  checkCustomerNames(salesForFlow.customerNames);
  checkDeletionIds(salesForFlow.deletionIds);
  checkFulfillmentSummary(salesForFlow.fulfillmentSummary);
});

test('订单明细：按编号读订单、产品、数量', () => {
  const f = fixture();
  try {
    const [line] = f.order.lines;
    assert.deepEqual(salesForFlow.orderLinesByIds(f.store, [line.id]).map((l) => ({ ...l })), [{ id: line.id, order_id: f.order.id, product_id: f.product.id, quantity: 100 }]);
    assert.deepEqual(salesForFlow.orderLinesByIds(f.store, []), []);
  } finally {
    f.store.close();
  }
});

test('版本号和引用快照：按编号的版本号；快照带表、编号、版本、归没归档', () => {
  const f = fixture();
  try {
    assert.deepEqual(salesForFlow.versionsFor(f.store, 'orders', [f.order.id]).map((r) => ({ ...r })), [{ id: f.order.id, version: f.order.version }]);
    assert.deepEqual(salesForFlow.versionsFor(f.store, 'customers', []), []);
    f.store.markArchived('products', f.loose.id, actor.id);
    const snapshots = salesForFlow.referenceSnapshots;
    assert.deepEqual(snapshots.customer(f.store, f.customer.id), ['customers', f.customer.id, f.customer.version, false]);
    assert.deepEqual(snapshots.product(f.store, f.loose.id).slice(0, 2), ['products', f.loose.id]);
    assert.equal(snapshots.product(f.store, f.loose.id)[3], true);
    assert.deepEqual(snapshots.order(f.store, f.order.id + 99), ['orders', f.order.id + 99, undefined, false]);
  } finally {
    f.store.close();
  }
});

test('删除计算里要删的收货厂区', () => {
  const graph = { ids: (table: string) => new Set([table]) };
  assert.deepEqual([...salesForFlow.deletedSiteIds(graph)], ['customer_sites']);
});

test('一行的送货进度：按千分整数算已送、剩余和状态', () => {
  assert.deepEqual(salesForFlow.lineShippingProgress(10, 4000), { shippedQuantity: 4, remainingQuantity: 6, shippingStatus: '部分发货' });
  assert.deepEqual(salesForFlow.lineShippingProgress(10, 12000), { shippedQuantity: 12, remainingQuantity: 0, shippingStatus: '已发完' });
  assert.equal(salesForFlow.lineShippingProgress(10, 0).shippingStatus, '未发货');
});
