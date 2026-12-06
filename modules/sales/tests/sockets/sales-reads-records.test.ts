// 插座 salesReads（几家共用的只读窗口）之一：按业务库读客户、产品、订单，补送货和备料进度。
// 重写客户产品订单时靠这些测试判断插座有没有接对。全部是虚构数据，只用内存库。
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { salesReads } from '../../server/index.js';
import { actor } from '../../../../tests/support/actor-fixture.js';
import { businessBase } from '../../../../tests/support/business-base-fixture.js';

function fixture() {
  const base = businessBase(actor);
  const customer = base.customer({ name: '虚构读法客户' });
  const product = base.product({ name: '虚构读法纸箱', customerId: customer.id });
  const order = base.order(customer, [base.line(product, 100)]);
  return { base, store: base.store, customer, product, order };
}

test('records：客户、产品按编号或全部读，归档的说了才读', () => {
  const f = fixture();
  try {
    const read = salesReads.records(f.store);
    const other = f.base.customer({ name: '虚构归档客户' });
    f.store.markArchived('customers', other.id, actor.id);
    assert.deepEqual(read.customers().map((c) => c.id), [f.customer.id]);
    assert.deepEqual(read.customers(true).map((c) => c.id), [other.id, f.customer.id], '新建的排前面');
    assert.deepEqual(read.customers(true, [other.id]).map((c) => c.name), ['虚构归档客户']);
    assert.equal(read.customer(other.id), undefined);
    assert.equal(read.customer(other.id, true)?.name, '虚构归档客户');
    assert.deepEqual(read.products().map((p) => [p.name, p.customerName]), [['虚构读法纸箱', '虚构读法客户']]);
    assert.equal(read.product(f.product.id)?.customerId, f.customer.id);
    f.store.markArchived('products', f.product.id, actor.id);
    assert.deepEqual(read.products(), []);
    assert.equal(read.product(f.product.id), undefined);
    assert.equal(read.product(f.product.id, true)?.id, f.product.id);
  } finally {
    f.store.close();
  }
});

test('records：订单一张、几张、全部，订单号和客户名', () => {
  const f = fixture();
  try {
    const read = salesReads.records(f.store);
    assert.equal(read.order(f.order.id)?.lines[0].quantity, 100);
    assert.equal(read.order(f.order.id + 99), undefined);
    assert.deepEqual(read.orders().map((o) => o.id), [f.order.id]);
    assert.deepEqual(read.ordersByIds([f.order.id]).map((o) => o.id), [f.order.id]);
    assert.deepEqual(read.ordersByIds([]), []);
    f.store.markArchived('orders', f.order.id, actor.id);
    assert.deepEqual(read.orders(), []);
    assert.deepEqual(read.orders(true).map((o) => o.id), [f.order.id]);
    assert.deepEqual(read.ordersByIds([f.order.id], true).map((o) => o.id), [f.order.id]);
    assert.deepEqual([...read.orderLabels([f.order.id]).values()], [{ id: f.order.id, number: f.order.number, customerName: '虚构读法客户' }]);
    assert.equal(read.orderLabels([]).size, 0);
  } finally {
    f.store.close();
  }
});

test('trackOrders：订单补上送货进度，顺序照给的', () => {
  const f = fixture();
  try {
    const [tracked] = salesReads.trackOrders(f.store, salesReads.records(f.store).ordersByIds([f.order.id]));
    assert.equal(tracked.id, f.order.id);
    assert.equal(tracked.shippingProgress, '未发货');
    assert.equal(tracked.lines[0].shippingStatus, '未发货');
    assert.deepEqual(salesReads.trackOrders(f.store, []), []);
  } finally {
    f.store.close();
  }
});
