// 插座 salesReads（几家共用的只读窗口）之一：按编号批量查名字、单号、所属、版本，引用快照，删除计算里的编号和单号。
// 重写客户产品订单时靠这些测试判断插座有没有接对。全部是虚构数据，只用内存库。
import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { DeletionRow } from '../../../core/server/index.js';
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

test('客户：名字（键照给的）、没归档的选项、订单的客户、按历史订单上的名字找客户', () => {
  const f = fixture();
  try {
    assert.deepEqual([...salesReads.customerNames(f.store.db, [f.customer.id, f.customer.id + 99])], [[f.customer.id, '虚构查名客户']]);
    assert.equal(salesReads.customerNames(f.store.db, []).size, 0);
    assert.deepEqual(salesReads.customerOptions(f.store.db), [{ id: f.customer.id, name: '虚构查名客户' }]);
    f.store.markArchived('customers', f.customer.id, actor.id);
    assert.deepEqual(salesReads.customerOptions(f.store.db), [], '归档的不进选项');
    assert.deepEqual([...salesReads.orderCustomers(f.store.db, [f.order.id])], [[f.order.id, f.customer.id]]);
    assert.deepEqual(salesReads.historyCustomerIds(f.store, ' 虚构查名客户 '), [f.customer.id]);
    assert.deepEqual(salesReads.historyCustomerIds(f.store, '虚构别家'), []);
  } finally {
    f.store.close();
  }
});

test('customerPatchInput：补丁没写收货厂区的不带厂区，写了的照写', () => {
  const merged = { name: '虚构客户', sites: [{ name: '虚构厂区' }] };
  assert.equal('sites' in salesReads.customerPatchInput(merged, { name: '虚构客户' }), false);
  assert.deepEqual(salesReads.customerPatchInput(merged, { sites: [] }).sites, [{ name: '虚构厂区' }]);
});

test('订单：单号、按存的客户名和供应方找、明细', () => {
  const f = fixture();
  try {
    assert.deepEqual([...salesReads.orderNumbers(f.store, [f.order.id])], [[f.order.id, f.order.number]]);
    assert.equal(salesReads.orderNumbers(f.store, []).size, 0);
    assert.deepEqual(salesReads.orderIdsByStoredNames(f.store.db, '查名客户'), [f.order.id]);
    assert.deepEqual(salesReads.orderIdsByStoredNames(f.store.db, '虚构供应方'), [f.order.id]);
    assert.deepEqual(salesReads.orderIdsByStoredNames(f.store.db, '没有这家'), []);
    const [line] = f.order.lines;
    assert.deepEqual(salesReads.orderLinesByIds(f.store, [line.id]).map((l) => ({ ...l })), [{ id: line.id, order_id: f.order.id, product_id: f.product.id, quantity: 100 }]);
    assert.deepEqual(salesReads.orderLinesByIds(f.store, []), []);
  } finally {
    f.store.close();
  }
});

test('产品：所属客户、客户的产品、下过单的', () => {
  const f = fixture();
  try {
    assert.deepEqual([...salesReads.productOwners(f.store, [f.product.id, f.loose.id])], [[f.product.id, f.customer.id], [f.loose.id, null]]);
    assert.deepEqual(salesReads.productIdsForCustomer(f.store, f.customer.id), [f.product.id]);
    assert.deepEqual([...salesReads.orderedProductIds(f.store, [f.product.id, f.loose.id])], [f.product.id]);
    assert.equal(salesReads.orderedProductIds(f.store, []).size, 0);
  } finally {
    f.store.close();
  }
});

test('版本：按编号的版本号，全部的版本、名字或单号和归没归档，引用快照', () => {
  const f = fixture();
  try {
    assert.deepEqual(salesReads.versionsFor(f.store, 'orders', [f.order.id]).map((r) => ({ ...r })), [{ id: f.order.id, version: f.order.version }]);
    assert.deepEqual(salesReads.versionsFor(f.store, 'customers', []), []);
    f.store.markArchived('products', f.loose.id, actor.id);
    assert.deepEqual(
      salesReads.namedVersions(f.store, 'products').map((r) => [r.id, r.name, r.archived]),
      [[f.product.id, '虚构查名纸箱', 0], [f.loose.id, '虚构没定客户纸箱', 1]],
    );
    assert.deepEqual(salesReads.namedVersions(f.store, 'customers').map((r) => r.name), ['虚构查名客户']);
    assert.deepEqual(salesReads.numberedVersions(f.store).map((r) => [r.id, r.number, r.version, r.archived]), [[f.order.id, f.order.number, f.order.version, 0]]);
    assert.deepEqual(salesReads.referenceSnapshots.customer(f.store, f.customer.id), ['customers', f.customer.id, f.customer.version, false]);
    assert.deepEqual(salesReads.referenceSnapshots.product(f.store, f.loose.id).slice(0, 2), ['products', f.loose.id]);
    assert.equal(salesReads.referenceSnapshots.product(f.store, f.loose.id)[3], true);
    assert.deepEqual(salesReads.referenceSnapshots.order(f.store, f.order.id + 99), ['orders', f.order.id + 99, undefined, false]);
  } finally {
    f.store.close();
  }
});

test('删除计算：要删的客户、订单、明细、产品、厂区的编号，订单的单号', () => {
  const asked: string[] = [];
  const graph = { ids: (table: string) => (asked.push(table), new Set([table])) };
  const ids = salesReads.deletionIds(graph);
  assert.deepEqual([...ids.customers, ...ids.orders, ...ids.lines, ...ids.products], ['customers', 'orders', 'order_lines', 'products']);
  assert.deepEqual([...salesReads.deletedSiteIds(graph)], ['customer_sites']);
  const row: DeletionRow = { __rowid: 1, id: 7, number: 'DD-虚构-7' };
  const byId = { byId: (table: string) => new Map(table === 'orders' ? [[7, row]] : []) };
  assert.equal(salesReads.orderNumberForDeletion(byId, 7), 'DD-虚构-7');
  assert.equal(salesReads.orderNumberForDeletion(byId, 8), undefined);
});

test('送货进度：按千分整数算已送、剩余和状态；整张单按每行状态汇总', () => {
  assert.deepEqual(salesReads.lineShippingProgress(10, 4000), { shippedQuantity: 4, remainingQuantity: 6, shippingStatus: '部分发货' });
  assert.deepEqual(salesReads.lineShippingProgress(10, 12000), { shippedQuantity: 12, remainingQuantity: 0, shippingStatus: '已发完' });
  assert.equal(salesReads.lineShippingProgress(10, 0).shippingStatus, '未发货');
  const sum = (states: ('已到齐' | '部分到货' | '未到货')[]) => salesReads.fulfillmentSummary(states, '已到齐', '部分到货', '未到货');
  assert.deepEqual(sum(['已到齐', '已到齐']), { progress: '已到齐', completedLines: 2, totalLines: 2 });
  assert.deepEqual(sum(['已到齐', '未到货']), { progress: '部分到货', completedLines: 1, totalLines: 2 });
  assert.deepEqual(sum(['未到货']), { progress: '未到货', completedLines: 0, totalLines: 1 });
  assert.deepEqual(sum([]), { progress: '未到货', completedLines: 0, totalLines: 0 });
});
