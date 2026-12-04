// 订单改单核对（modules/flow/server/rules/order-edit-guard.ts）：有生产、送货记录时拦普通修改。内存库、虚构数据。
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { saveBusinessRecord } from '../../sales/server/index.js';
import { orderEditGuard } from '../server/rules/order-edit-guard.js';
import { businessFixture, orderOf, trackedOrderOf } from '../../../tests/support/flow-fixture.js';

test('已发数量、订料进度、改单核对：按有效单据算，改单核对只负责拦截', () => {
  const f = businessFixture();
  try {
    const lineId = f.order.lines[0].id;
    assert.equal(trackedOrderOf(f.store, f.order.id, true).materialProgress, 'none', '没关联采购的订单订料进度为空');
    const previous = orderOf(f.store, f.order.id, true);
    assert.equal(orderEditGuard(f.store.db, previous), undefined, '没有关联单据不限制改单');

    f.arrival('100');
    const t = f.task('600');
    f.production(t.id, '600');
    f.confirm('delivery', { customerId: f.customer.id, lines: [{ orderId: f.order.id, orderLineId: lineId, stockId: f.finished.id, quantity: '400' }] });
    const view = trackedOrderOf(f.store, f.order.id, true);
    assert.deepEqual([view.lines[0].shippedQuantity, view.lines[0].remainingQuantity, view.shippingProgress], [400, 600, '部分发货']);

    const guard = orderEditGuard(f.store.db, view);
    assert.ok(guard);
    const now = view,
      next = (change: Partial<{ customerId: number; status: typeof now.status; quantity: number }>) => ({
        customerId: change.customerId ?? now.customerId,
        status: change.status ?? now.status,
        lines: now.lines.map((l) => ({ ...l, unit: l.unit ?? '只', quantity: change.quantity ?? l.quantity })),
      });
    // 有生产、送货记录：普通修改不能改数量、不能改状态；不改这些的照常保存，明细原地改
    assert.throws(() => guard(next({ quantity: 2000 })), /不能改变客户、产品明细、规格、数量或单位/);
    assert.throws(() => guard(next({ status: '已确认' })), /状态由实际交付进度维护/);
    assert.doesNotThrow(() => guard(next({})));
    // 本机管理员把已出库的订单改成待确认：保存后按全部单据重算（做了 600、要 1000，还在生产中），不停在待确认
    saveBusinessRecord(
      f.store,
      { entity: 'orders', action: 'update', id: f.order.id, input: { ...now, status: '待确认' } },
      { source: 'manual-ui', operatorId: f.actor.id, superAdminMode: true, actor: f.actor },
    );
    assert.equal(orderOf(f.store, f.order.id).status, '生产中');
  } finally {
    f.store.close();
  }
});
