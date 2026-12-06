// 插座 salesForOverview 的验收测试：读客户产品订单和进度、按客户产品圈订单，经营概况读这段时间的订单、数待办逾期，今日页要读的订单编号这一组
// （插座在 modules/sales/server/sockets/sales-for-overview.ts）。只经出口拿插座值；全部是虚构数据，只用内存库。
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { salesForOverview } from '../../server/index.js';
import { actor } from '../../../../tests/support/actor-fixture.js';
import { businessBase } from '../../../../tests/support/business-base-fixture.js';
import { checkOrderIdsFor, checkRecords, checkTrackOrders } from './shared-reads-checks.js';

function fixture() {
  const base = businessBase(actor);
  const customer = base.customer({ name: '虚构圈单客户' });
  const order = base.order(customer, [base.line(base.product({ name: '虚构圈单纸箱' }), 100)]);
  return { store: base.store, order };
}

test('几家都有的读法：客户产品订单、送货进度、按客户产品圈订单', () => {
  checkRecords(salesForOverview.records);
  checkTrackOrders(salesForOverview.trackOrders, salesForOverview.records);
  checkOrderIdsFor(salesForOverview.orderIdsFor);
});

test('periodOrders：按订单列表的筛选读这段时间带进度的订单和归档的编号', () => {
  const f = fixture();
  try {
    const period = salesForOverview.periodOrders(f.store, { start: '2026-10-01', end: '2026-10-31' });
    assert.deepEqual(period.rows.map((o) => o.id), [f.order.id]);
    assert.equal(period.archivedIds.size, 0);
    assert.deepEqual(salesForOverview.periodOrders(f.store, { start: '2026-11-01', end: '2026-11-30' }).rows, []);
  } finally {
    f.store.close();
  }
});

test('openOrderCounts、todayOrderIds：待处理、逾期、历史的张数，今日页要读的订单', () => {
  const f = fixture();
  try {
    assert.deepEqual({ ...salesForOverview.openOrderCounts(f.store, '2026-10-15', new Set()) }, { pending: 1, overdue: 0, history: 0 });
    assert.equal(salesForOverview.openOrderCounts(f.store, '2026-11-15', new Set()).overdue, 1, '过了交期算逾期');
    assert.equal(salesForOverview.openOrderCounts(f.store, '2026-10-15', new Set([f.order.id])).pending, 0, '归档的不数');
    assert.deepEqual(salesForOverview.todayOrderIds(f.store, '2026-12-01'), [f.order.id], '还能送的都要读');
    f.store.markArchived('orders', f.order.id, actor.id);
    assert.deepEqual(salesForOverview.todayOrderIds(f.store, '2026-12-01'), []);
    assert.deepEqual(salesForOverview.todayOrderIds(f.store, '2026-10-01'), [f.order.id], '这天起下单的归档也算');
  } finally {
    f.store.close();
  }
});
