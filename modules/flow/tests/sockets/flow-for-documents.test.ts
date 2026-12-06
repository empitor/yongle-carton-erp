// 插座 flowForDocuments：单据导出导出送货单要的内容、导出前核对、交付完成时出库，按编号读单据状态。重写单据流转时靠这些测试判断插座有没有接对。
// 只经出口拿插座值；全部是虚构数据、内存库。
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { flowForDocuments } from '../../server/index.js';
import { deliverySetup } from '../../../../tests/support/delivery-fixture.js';
import { flowFixture } from '../../../../tests/support/flow-fixture.js';
import { actor } from '../../../../tests/support/actor-fixture.js';

test('库存够：核对不报错，出库后变送货中、扣掉库存，读得到新状态', (t) => {
  const f = deliverySetup(t);
  const docs = flowForDocuments.documents(f.store);
  assert.equal(docs.get(f.delivery.id).status, 'draft');
  docs.checkShippable(f.delivery.id, actor);
  const shipped = docs.shipDelivery(f.delivery.id, docs.get(f.delivery.id).version, actor);
  assert.equal(shipped.status, 'confirmed');
  assert.equal(docs.get(f.delivery.id).status, 'confirmed');
  assert.equal(f.balance(), 400000);
});

test('库存不够：核对就拦下；版本对不上不出库', (t) => {
  const f = deliverySetup(t, '100');
  const docs = flowForDocuments.documents(f.store);
  assert.throws(() => docs.checkShippable(f.delivery.id, actor));
  const g = deliverySetup(t);
  const other = flowForDocuments.documents(g.store);
  assert.throws(() => other.shipDelivery(g.delivery.id, other.get(g.delivery.id).version + 1, actor));
  assert.equal(g.balance(), 1000000);
});

test('送货单导出：单据、客户、每行带订单的资料；取消的送货单不能导出', () => {
  const f = flowFixture();
  const order = f.order(100);
  f.stockIn('50');
  const line = { orderId: order.id, orderLineId: order.lines[0].id, stockId: f.finished.id, quantity: '5' };
  const draft = f.draft('delivery', { customerId: f.customer.id, lines: [line] });
  const out = flowForDocuments.deliveryForExport(f.store, draft.id);
  assert.deepEqual([out.record.id, out.customer?.name, out.lines.length, out.lines[0].orderNumber], [draft.id, f.customer.name, 1, order.number]);
  f.flow.cancel(draft.id, { version: draft.version, reason: '虚构取消', acknowledged: true }, actor);
  assert.throws(() => flowForDocuments.deliveryForExport(f.store, draft.id), /不能导出/);
});
