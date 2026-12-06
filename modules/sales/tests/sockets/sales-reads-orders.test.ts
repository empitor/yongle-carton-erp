// 插座 salesReads（几家共用的只读窗口）之一：按条件圈订单（日期段、列表筛选、今日页、客户和产品、可能重复的、客户订单号）和计数。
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

test('filterOrders、periodOrders：按订单列表的筛选（客户、日期、状态）圈带进度的订单', () => {
  const f = fixture();
  try {
    const tracked = salesReads.trackOrders(f.store, salesReads.records(f.store).orders());
    assert.equal(salesReads.filterOrders({ customerId: f.customer.id }, tracked).length, 1);
    assert.equal(salesReads.filterOrders({ customerId: f.customer.id + 99 }, tracked).length, 0);
    assert.equal(salesReads.filterOrders({ status: '已发货' }, tracked).length, 0);
    const period = salesReads.periodOrders(f.store, { start: '2026-10-01', end: '2026-10-31' });
    assert.deepEqual(period.rows.map((o) => o.id), [f.order.id]);
    assert.equal(period.archivedIds.size, 0);
    assert.deepEqual(salesReads.periodOrders(f.store, { start: '2026-11-01', end: '2026-11-30' }).rows, []);
  } finally {
    f.store.close();
  }
});

test('openOrderCounts、todayOrderIds：待处理、逾期、历史的张数，今日页要读的订单', () => {
  const f = fixture();
  try {
    assert.deepEqual({ ...salesReads.openOrderCounts(f.store, '2026-10-15', new Set()) }, { pending: 1, overdue: 0, history: 0 });
    assert.equal(salesReads.openOrderCounts(f.store, '2026-11-15', new Set()).overdue, 1, '过了交期算逾期');
    assert.equal(salesReads.openOrderCounts(f.store, '2026-10-15', new Set([f.order.id])).pending, 0, '归档的不数');
    assert.deepEqual(salesReads.todayOrderIds(f.store, '2026-12-01'), [f.order.id], '还能送的都要读');
    f.store.markArchived('orders', f.order.id, actor.id);
    assert.deepEqual(salesReads.todayOrderIds(f.store, '2026-12-01'), []);
    assert.deepEqual(salesReads.todayOrderIds(f.store, '2026-10-01'), [f.order.id], '这天起下单的归档也算');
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

test('duplicateOrderCandidates、ordersWithPurchaseOrder：同客户同客户订单号或同日期交期的，客户订单号找订单', () => {
  const f = fixture();
  try {
    const byNumber = salesReads.duplicateOrderCandidates(f.store, { mode: 'existing', id: f.customer.id }, { externalPurchaseOrder: 'po-虚构-1' });
    assert.deepEqual(byNumber.map((o) => o.id), [f.order.id], '客户订单号按宽松的键比');
    const byDates = salesReads.duplicateOrderCandidates(f.store, { mode: 'new', name: '虚构圈单客户' }, { orderDate: '2026-10-01', deliveryDate: '2026-10-30' });
    assert.deepEqual(byDates.map((o) => o.id), [f.order.id]);
    assert.deepEqual(salesReads.duplicateOrderCandidates(f.store, { mode: 'existing', id: f.customer.id }, { orderDate: '2026-09-01' }), []);
    assert.deepEqual(salesReads.ordersWithPurchaseOrder(f.store, 'PO-虚构-1').map((o) => o.id), [f.order.id]);
    assert.deepEqual(salesReads.ordersWithPurchaseOrder(f.store, 'PO-虚构-9'), []);
  } finally {
    f.store.close();
  }
});
