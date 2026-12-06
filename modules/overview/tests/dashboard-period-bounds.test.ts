// 经营概况只组装这段时间的和实时数要看的（modules/overview/server/period-records.ts、modules/sales/server/order-list.ts 的
// periodOrders、openOrderCounts，modules/operations/server/ledger/read-purchases.ts 的 periodPurchaseIds）：
// 起止当天和前后一天、跨月、闰年 2 月 29 日；区间外没办完的订单、还差没到的采购单仍算进实时数，已归档的不算；还差没到的按已到货缓存圈候选。内存库、虚构数据。
import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Actor } from '../../core/server/index.js';
import { changeLifecycle } from '../../lifecycle/tests/lifecycle-support-fixture.js';
import { buildDashboard } from '../server/dashboard.js';
import { periodOrders } from '../server/period-records.js';
import { pageActor } from '../../../tests/support/actor-fixture.js';
import { businessBase } from '../../../tests/support/business-base-fixture.js';
import { receiveLines } from '../../../tests/support/receive-fixture.js';
import { tamperReceivedUnits } from '../../operations/tests/stock-changes-fixture.js';

const actor: Actor = pageActor({ id: 'period-bounds', name: '虚构区间操作员', permissions: ['business:edit'], role: 'admin' });
/** 闰年二月整月，“今天”是 2 月 29 日（两个月前是 2023-12-29） */
const range = { start: '2024-02-01', end: '2024-02-29' };
const date = '2024-02-29';

function scene() {
  const base = businessBase(actor),
    { store, ops } = base;
  const customer = base.customer({ name: '虚构区间客户' }),
    product = base.product({ name: '虚构区间纸箱' }),
    supplier = base.supplier({ name: '虚构区间供应商' }),
    raw = base.raw({ name: '虚构区间纸板' });
  const order = (orderDate: string, deliveryDate: string, status: string) =>
    base.order(customer, [base.line(product, 10)], { orderDate, deliveryDate, status });
  const purchase = (orderDate: string, status: string, received?: { date: string; quantity: string }) => {
    const saved = ops.savePurchase(
      { supplierId: supplier.id, status, orderDate, lines: [{ ...raw, stockItemId: raw.id, quantity: '100', unitPrice: '1', priceBasis: 'quantity' }] },
      actor,
    );
    if (received) receiveLines(store, saved.id, { date: received.date, items: [{ lineId: saved.lines[0].id, quantity: received.quantity }] }, actor);
    return ops.views.purchases(false, saved.id)[0];
  };
  const archive = (entity: 'orders' | 'purchases', record: { id: number; version: number }) => {
    assert.ok(changeLifecycle(store, entity, { action: 'archive', items: [{ id: record.id, version: record.version }] }, actor).results[0].success);
    return record.id;
  };
  return { base, store, order, purchase, archive };
}

test('经营概况的订单：起止当天算进区间、前后一天不算；区间外没办完的算进待办和逾期，已归档的不算；历史按两个月前那天分界', (t) => {
  const { store, order, archive } = scene();
  t.after(() => store.close());
  const dayBefore = order('2024-01-31', '2024-02-10', '已确认'),
    startDay = order('2024-02-01', '2024-02-29', '已确认'),
    today = order('2024-02-29', '2024-03-01', '生产中'),
    tomorrow = order('2024-03-01', '2024-03-05', '待发货'),
    cancelled = order('2024-02-20', '2024-02-25', '已取消');
  const historyLast = order('2023-12-28', '2024-01-05', '已发货');
  order('2023-12-29', '2024-01-05', '已发货');
  const archivedInRange = archive('orders', order('2024-02-15', '2024-02-20', '已发货'));
  archive('orders', order('2023-11-01', '2023-11-10', '已发货'));
  // 没办完却带着归档标记的（直接打标记模拟）：待办、逾期、“起之前没办完的也留着”都不算它
  const archivedPending = order('2024-01-20', '2024-01-25', '已确认');
  store.markArchived('orders', archivedPending.id, actor.id);

  const { rows } = periodOrders(store, range);
  assert.deepEqual(rows.map((o) => o.id).sort((a, b) => a - b), [startDay.id, today.id, cancelled.id, archivedInRange].sort((a, b) => a - b));
  const dashboard = buildDashboard(store, rows, range, date, { workbench: false });
  assert.deepEqual(dashboard.overview.orders, { total: 4, archived: 1, pendingInRange: 2, pendingAll: 4, overdueAll: 1, history: 1 });
  assert.equal(dashboard.count, 3, '已取消的不算有效订单，已归档的算');
  assert.deepEqual(dashboard.recentOrders.map((o) => o.id), [today.id, cancelled.id, startDay.id], '最近的订单不列已归档的');
  assert.ok(![dayBefore.id, tomorrow.id, historyLast.id].some((id) => rows.some((o) => o.id === id)));

  const retained = periodOrders(store, { ...range, view: 'current', retainPending: '1' }).rows.map((o) => o.id);
  assert.deepEqual(retained.sort((a, b) => a - b), [dayBefore.id, startDay.id, today.id, cancelled.id, archivedInRange].sort((a, b) => a - b),
    '起之前没办完的只留没归档的');
  // 交期是“今天”的不算逾期，换成第二天就算
  assert.equal(buildDashboard(store, rows, range, '2024-03-01', { workbench: false }).overview.orders.overdueAll, 2);
});

test('经营概况的采购单：起止当天算进区间、前后一天不算；区间外还差没到的算进待到货和还差多少，到齐的、取消的、已归档的不算', (t) => {
  const { store, purchase, archive } = scene();
  t.after(() => store.close());
  purchase('2024-01-31', '已订货');
  const startDay = purchase('2024-02-01', '已订货', { date: '2024-02-05', quantity: '100' }),
    today = purchase('2024-02-29', '已订货', { date: '2024-02-29', quantity: '40' });
  purchase('2024-03-01', '待订货');
  purchase('2024-01-15', '已订货', { date: '2024-01-20', quantity: '100' });
  purchase('2024-01-20', '已取消');
  const archivedInRange = archive('purchases', purchase('2024-02-10', '已订货', { date: '2024-02-12', quantity: '100' }));
  archive('purchases', purchase('2024-01-05', '已订货', { date: '2024-01-06', quantity: '100' }));
  const archivedPending = purchase('2024-01-25', '已订货');
  store.markArchived('purchases', archivedPending.id, actor.id);

  const purchases = buildDashboard(store, [], range, date, { workbench: false }).overview.purchases;
  assert.deepEqual(
    { total: purchases.total, archived: purchases.archived, pending: purchases.pending, pendingAll: purchases.pendingAll, amount: purchases.amount },
    { total: 3, archived: 1, pending: 1, pendingAll: 3, amount: '300.0000000' },
  );
  assert.deepEqual(purchases.outstanding, [{ unit: '张', quantity: '260', itemCount: 3 }]);
  assert.deepEqual(purchases.recent.map((p) => p.id), [today.id, startDay.id], '最近的采购单只列区间里没归档的');
  assert.ok(!purchases.recent.some((p) => p.id === archivedInRange));
});

test('有意的取舍：区间外的采购单按已到货缓存圈“还差没到”（同采购单列表“未到齐”、今日页），缓存说到齐、到货单说没到齐的不算进待到货和还差多少；区间里的照到货单算', (t) => {
  const { store, purchase } = scene();
  t.after(() => store.close());
  const outside = purchase('2024-01-31', '已订货', { date: '2024-02-02', quantity: '40' }),
    inside = purchase('2024-02-10', '已订货', { date: '2024-02-12', quantity: '40' });
  // 两张都把缓存改成到齐（各差 60 张），到货单还是只到了 40 张；缓存对不上由库存一致性核对报出
  tamperReceivedUnits(store, [outside.id, inside.id], 60_000);
  const purchases = buildDashboard(store, [], range, date, { workbench: false }).overview.purchases;
  assert.deepEqual({ total: purchases.total, pending: purchases.pending, pendingAll: purchases.pendingAll }, { total: 1, pending: 1, pendingAll: 1 });
  assert.deepEqual(purchases.outstanding, [{ unit: '张', quantity: '60', itemCount: 1 }]);
});
