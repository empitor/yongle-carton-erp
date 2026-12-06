// 今日页与经营概况的月度统计（modules/overview/server/workbench.ts、dashboard.ts）：已归档记录按日期圈出后再按编号读，不扫全部历史。
import assert from 'node:assert/strict';
import { mock, test } from 'node:test';
import type { Actor } from '../../core/server/index.js';
import { changeLifecycle } from '../../lifecycle/tests/lifecycle-support-fixture.js';
import { OperationsService } from '../../operations/server/index.js';
import { orderDashboard } from '../server/dashboard.js';
import { buildToday } from '../server/workbench.js';
import { pageActor } from '../../../tests/support/actor-fixture.js';
import { businessBase, damageOrderCost } from '../../../tests/support/business-base-fixture.js';

const actor: Actor = pageActor({ id: 'perf-operator', name: '虚构测试操作员', permissions: ['business:edit'] });
function isViewsProto(v: unknown): v is OperationsService['views'] {
  return typeof v === 'object' && v !== null && 'purchases' in v;
}
type RecordIds = Parameters<OperationsService['items']>[1];
function directCalls<A extends readonly unknown[]>(
  from: RegExp,
  name: string,
  calls: readonly { arguments: A; result?: readonly { id: number }[]; stack: Error }[],
  idsArg: (args: A) => RecordIds,
) {
  return calls
    .filter((c) => from.test(String(c.stack.stack).split('\n')[2] || ''))
    .map((c) => ({ name, byIds: idsArg(c.arguments), ids: (c.result ?? []).map((r) => r.id) }));
}

test('今日页、经营概况的月度统计只读这段时间里已归档的订单和采购单，不把全部历史（连已归档的）组装一遍', () => {
  const base = businessBase(actor),
    { store, ops } = base;
  const customer = base.customer({ name: '虚构归档客户' }),
    product = base.product({ name: '虚构归档纸箱' }),
    supplier = base.supplier({ name: '虚构归档供应商' });
  const archived = (entity: 'orders' | 'purchases', record: { id: number; version: number }) => {
    assert.ok(changeLifecycle(store, entity, { action: 'archive', items: [{ id: record.id, version: record.version }] }, actor).results[0].success);
    return record.id;
  };
  const order = (orderDate: string) =>
    base.order(customer, [{ productId: product.id, quantity: 10, unitPriceCents: 100 }], { orderDate, deliveryDate: '2026-12-30', status: '已发货' });
  const purchase = (orderDate: string) =>
    ops.savePurchase({ supplierId: supplier.id, orderDate, status: '已取消', lines: [{ name: '虚构纸板', unit: '张', length: 1000, width: 800, dimensionUnit: 'mm', quantity: '5', priceBasis: 'quantity' }] }, actor);
  const oldOrder = archived('orders', order('2026-01-05'));
  archived('purchases', purchase('2026-01-02'));
  const recentOrder = order('2026-10-05'),
    recentPurchase = archived('purchases', purchase('2026-10-02'));
  archived('orders', recentOrder);
  damageOrderCost(store, oldOrder);
  const viewsProto: unknown = Reflect.getPrototypeOf(ops.views);
  assert.ok(isViewsProto(viewsProto));
  const spies = {
    purchases: mock.method(OperationsService.prototype, 'purchases'),
    viewPurchases: mock.method(viewsProto, 'purchases'),
  };
  try {
    assert.equal(buildToday(store, '2026-10-31').summary.monthOrderCents, recentOrder.totalCents);
    const dashboard = orderDashboard(store, { start: '2026-10-01', end: '2026-10-31' });
    assert.equal(dashboard.amountCents, recentOrder.totalCents);
    assert.equal(dashboard.count, 1);
    assert.ok(spies.purchases.mock.calls.every((c) => !c.arguments[0] || c.arguments[1] !== undefined), '带已归档的采购单只按编号读');
    assert.deepEqual(
      directCalls(/period-records/, 'purchases', spies.viewPurchases.mock.calls.filter((c) => c.arguments[0]), (a) => a[1]).map((r) => r.ids),
      [[recentPurchase]],
    );
  } finally {
    for (const spy of Object.values(spies)) spy.mock.restore();
    store.close();
  }
});
