// 插座 salesReads（几家共用的只读窗口）之一：按条件圈订单（日期段、客户和产品）。
// 重写客户产品订单时靠这些测试判断插座有没有接对。全部是虚构数据，只用内存库。
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { salesReads } from '../../server/index.js';
import { actor } from '../../../../tests/support/actor-fixture.js';
import { businessBase } from '../../../../tests/support/business-base-fixture.js';

function fixture() {
  const base = businessBase(actor);
  const customer = base.customer({ name: '虚构圈单客户' });
  const product = base.product({ name: '虚构圈单纸箱' });
  const order = base.order(customer, [base.line(product, 100)], { externalPurchaseOrder: 'PO-虚构-1', supplierName: '虚构供应方' });
  return { base, store: base.store, customer, product, order };
}

test('ordersBetween：日期段里算数的订单表头', () => {
  const f = fixture();
  try {
    const [head] = salesReads.ordersBetween(f.store.db, '2026-10-01', '2026-10-31');
    assert.deepEqual([head.id, head.number, head.order_date, head.customer_name, head.status], [f.order.id, f.order.number, '2026-10-01', '虚构圈单客户', '已确认']);
    assert.equal(head.total_cents, 10000);
    assert.deepEqual(salesReads.ordersBetween(f.store.db, '2026-11-01', '2026-11-30'), []);
  } finally {
    f.store.close();
  }
});

test('orderIdsFor：按客户、产品圈订单编号，都不给是全部', () => {
  const f = fixture();
  try {
    assert.deepEqual(salesReads.orderIdsFor(f.store, {}), [f.order.id]);
    assert.deepEqual(salesReads.orderIdsFor(f.store, { customerId: f.customer.id }), [f.order.id]);
    assert.deepEqual(salesReads.orderIdsFor(f.store, { productIds: [f.product.id] }), [f.order.id]);
    assert.deepEqual(salesReads.orderIdsFor(f.store, { customerId: f.customer.id + 99, productIds: [f.product.id] }), []);
  } finally {
    f.store.close();
  }
});
