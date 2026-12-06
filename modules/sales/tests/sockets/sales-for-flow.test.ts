// 插座 salesForFlow：客户产品订单交给单据流转服务端的只读（产品、按编号读客户、按编号读带进度的订单）。
// 重写客户产品订单时靠这些测试判断插座有没有接对。全部是虚构数据，只用内存库。
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { salesForFlow } from '../../server/index.js';
import { actor } from '../../../../tests/support/actor-fixture.js';
import { businessBase, standardRecords } from '../../../../tests/support/business-base-fixture.js';

function fixture() {
  const base = businessBase(actor);
  const records = standardRecords(base);
  const order = base.order(records.customer, [base.line(records.product, 100)]);
  return { base, store: base.store, ...records, order };
}

test('产品：没归档的全部产品', () => {
  const f = fixture();
  try {
    assert.deepEqual(salesForFlow.products(f.store).map((p) => p.id), [f.product.id]);
  } finally {
    f.store.close();
  }
});

test('客户：只读给的编号，归档的也读', () => {
  const f = fixture();
  try {
    const other = f.base.customer({ name: '虚构客户乙' });
    f.store.markArchived('customers', other.id, actor.id);
    assert.deepEqual(salesForFlow.customers(f.store, [other.id]).map((c) => c.name), ['虚构客户乙']);
    assert.deepEqual(salesForFlow.customers(f.store, []), []);
  } finally {
    f.store.close();
  }
});

test('订单：按编号读，补上送货进度；没有的编号不出', () => {
  const f = fixture();
  try {
    const [tracked] = salesForFlow.trackedOrders(f.store, [f.order.id, f.order.id + 99]);
    assert.equal(tracked.id, f.order.id);
    assert.equal(tracked.lines[0].shippingStatus, '未发货');
    assert.equal(salesForFlow.trackedOrders(f.store, [f.order.id + 99]).length, 0);
  } finally {
    f.store.close();
  }
});
