// 插座 salesForFlow：客户产品订单交给单据流转服务端的读法（产品、按编号读客户、按编号读带进度的订单），
// 和只给订单进度用的订单状态写回、合计重算。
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

test('订单状态写回：改成给的状态，版本加一', () => {
  const f = fixture();
  try {
    const [before] = salesForFlow.trackedOrders(f.store, [f.order.id]);
    salesForFlow.setDerivedOrderStatus(f.store, f.order.id, '生产中');
    const [after] = salesForFlow.trackedOrders(f.store, [f.order.id]);
    assert.equal(after.status, '生产中');
    assert.equal(after.version, before.version + 1);
  } finally {
    f.store.close();
  }
});

test('合计重算：按明细算回对不上的合计，对得上的不动', () => {
  const f = fixture();
  try {
    const other = f.base.order(f.customer, [f.base.line(f.product, 30)]);
    const read = (id: number) => salesForFlow.trackedOrders(f.store, [id])[0];
    const [right, kept] = [read(f.order.id), read(other.id)];
    f.store.db.prepare('UPDATE orders SET total_cents=1 WHERE id=?').run(f.order.id);
    salesForFlow.recomputeOrderTotals(f.store);
    assert.equal(read(f.order.id).totalCents, right.totalCents);
    assert.equal(read(f.order.id).version, right.version + 1);
    assert.deepEqual([read(other.id).totalCents, read(other.id).version], [kept.totalCents, kept.version]);
  } finally {
    f.store.close();
  }
});

test('送货单抄订单税费：规范的照写，空着的只抄认不出的原话，都没有的不写', () => {
  assert.deepEqual(salesForFlow.orderTaxSnapshot({ taxRate: 13, taxMode: '含税' }), { taxRate: '13', taxMode: '含税' });
  assert.deepEqual(salesForFlow.orderTaxSnapshot({}), { taxRate: undefined, taxMode: undefined });
  assert.equal(salesForFlow.orderTaxSnapshot({ taxText: '口径：含运费' }).taxMode?.endsWith('含运费'), true);
});
