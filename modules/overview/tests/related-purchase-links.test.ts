// 从订单、关联记录核对采购明细按行区分订单（删订单的连带、订货单合并见 tests/business/purchase-order-links.test.ts）。
import { sales } from '../../sales/server/index.js';
import { trackedOrder, trackOrders } from '../../sales/tests/sales-support-fixture.js';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { relatedBusiness } from '../server/related-business.js';
import { purchaseLinksFixture } from '../../../tests/support/purchase-links-fixture.js';

test('一张采购单可以给几张订单订料：明细各自关联订单，两张订单都看得到这张采购', (t) => {
  const f = purchaseLinksFixture();
  t.after(() => f.store.close());
  assert.deepEqual(f.purchase.orderIds.sort(), [f.a.id, f.b.id].sort());
  assert.deepEqual(
    f.purchase.customerOrders.map((o) => o.number).sort(),
    [f.a.number, f.b.number].sort(),
  );
  assert.deepEqual(
    f.purchase.lines.map((l) => l.customerOrderNumber),
    [f.a.number, f.b.number],
  );
  for (const order of [f.a, f.b]) {
    assert.equal(trackedOrder(f.store, order.id, true)?.materialProgress, 'pending', '订料进度按每行关联的订单算');
    const related = relatedBusiness(f.store, 'orders', order.id);
    assert.deepEqual(related?.purchases.map((p) => p.id), [f.purchase.id]);
  }
  const fromPurchase = relatedBusiness(f.store, 'purchases', f.purchase.id);
  assert.deepEqual(fromPurchase?.orders.map((o) => o.id).sort(), [f.a.id, f.b.id].sort());
  assert.deepEqual(f.purchase.lines.map((l) => l.customerOrderId), [f.a.id, f.b.id]);
  // 订料进度：按一张订单、按几张订单、全部订单三种读法结果一样
  assert.deepEqual(trackOrders(f.store, sales.records(f.store).ordersByIds([f.a.id, f.b.id], true)).map((o) => o.materialProgress), ['pending', 'pending']);
  assert.deepEqual(trackOrders(f.store, sales.records(f.store).orders(true)).map((o) => o.materialProgress), ['pending', 'pending']);
});
