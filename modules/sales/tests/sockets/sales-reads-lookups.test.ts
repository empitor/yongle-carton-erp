// 插座 salesReads（几家共用的只读窗口）之一：按编号批量查名字、单号、所属、版本，删除计算里的编号，整张单的进度。
// 重写客户产品订单时靠这些测试判断插座有没有接对。全部是虚构数据，只用内存库。
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { salesReads } from '../../server/index.js';
import { actor } from '../../../../tests/support/actor-fixture.js';
import { businessBase } from '../../../../tests/support/business-base-fixture.js';

function fixture() {
  const base = businessBase(actor);
  const customer = base.customer({ name: '虚构查名客户' });
  const product = base.product({ name: '虚构查名纸箱', customerId: customer.id });
  const loose = base.product({ name: '虚构没定客户纸箱' });
  const order = base.order(customer, [base.line(product, 100)], { supplierName: '虚构供应方' });
  return { base, store: base.store, customer, product, loose, order };
}

test('客户：名字（键照给的）、没归档的选项、订单的客户', () => {
  const f = fixture();
  try {
    assert.deepEqual([...salesReads.customerNames(f.store.db, [f.customer.id, f.customer.id + 99])], [[f.customer.id, '虚构查名客户']]);
    assert.equal(salesReads.customerNames(f.store.db, []).size, 0);
    assert.deepEqual(salesReads.customerOptions(f.store.db), [{ id: f.customer.id, name: '虚构查名客户' }]);
    f.store.markArchived('customers', f.customer.id, actor.id);
    assert.deepEqual(salesReads.customerOptions(f.store.db), [], '归档的不进选项');
    assert.deepEqual([...salesReads.orderCustomers(f.store.db, [f.order.id])], [[f.order.id, f.customer.id]]);
  } finally {
    f.store.close();
  }
});

test('订单号；产品：所属客户、客户的产品', () => {
  const f = fixture();
  try {
    assert.deepEqual([...salesReads.orderNumbers(f.store, [f.order.id])], [[f.order.id, f.order.number]]);
    assert.equal(salesReads.orderNumbers(f.store, []).size, 0);
    assert.deepEqual([...salesReads.productOwners(f.store, [f.product.id, f.loose.id])], [[f.product.id, f.customer.id], [f.loose.id, null]]);
    assert.deepEqual(salesReads.productIdsForCustomer(f.store, f.customer.id), [f.product.id]);
  } finally {
    f.store.close();
  }
});

test('版本：全部的版本、名字或单号和归没归档', () => {
  const f = fixture();
  try {
    f.store.markArchived('products', f.loose.id, actor.id);
    assert.deepEqual(
      salesReads.namedVersions(f.store, 'products').map((r) => [r.id, r.name, r.archived]),
      [[f.product.id, '虚构查名纸箱', 0], [f.loose.id, '虚构没定客户纸箱', 1]],
    );
    assert.deepEqual(salesReads.namedVersions(f.store, 'customers').map((r) => r.name), ['虚构查名客户']);
    assert.deepEqual(salesReads.numberedVersions(f.store).map((r) => [r.id, r.number, r.version, r.archived]), [[f.order.id, f.order.number, f.order.version, 0]]);
  } finally {
    f.store.close();
  }
});

test('删除计算：要删的客户、订单、明细、产品的编号', () => {
  const asked: string[] = [];
  const graph = { ids: (table: string) => (asked.push(table), new Set([table])) };
  const ids = salesReads.deletionIds(graph);
  assert.deepEqual([...ids.customers, ...ids.orders, ...ids.lines, ...ids.products], ['customers', 'orders', 'order_lines', 'products']);
});

test('整张单的进度：按每行状态汇总', () => {
  const sum = (states: ('已到齐' | '部分到货' | '未到货')[]) => salesReads.fulfillmentSummary(states, '已到齐', '部分到货', '未到货');
  assert.deepEqual(sum(['已到齐', '已到齐']), { progress: '已到齐', completedLines: 2, totalLines: 2 });
  assert.deepEqual(sum(['已到齐', '未到货']), { progress: '部分到货', completedLines: 1, totalLines: 2 });
  assert.deepEqual(sum(['未到货']), { progress: '未到货', completedLines: 0, totalLines: 1 });
  assert.deepEqual(sum([]), { progress: '未到货', completedLines: 0, totalLines: 0 });
});
