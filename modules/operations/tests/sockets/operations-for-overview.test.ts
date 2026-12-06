// 插座 operationsForOverview：业务总览的首页、工作台、记录详情读库存品、流水、采购单、没到齐的订货单、产品的成品库存。
// 重写采购库存时靠这些测试判断插座有没有接对。只经出口拿插座值；全部是虚构数据、内存库。
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { operationsForOverview } from '../../server/index.js';
import { actor } from '../../../../tests/support/actor-fixture.js';
import { flowFixture } from '../../../../tests/support/flow-fixture.js';
import { orderedPurchase } from '../../../../tests/support/receive-fixture.js';

test('库存品、流水、采购单视图和入库流水条数', () => {
  const f = flowFixture();
  const p = orderedPurchase(f, actor, ['1000']);
  p.receive('400', '虚构送货单-03');
  f.stockIn('10');
  const stock = operationsForOverview.stock(f.store);
  assert.deepEqual(stock.views.items(false, f.raw.id).map((i) => i.balanceUnits), [400000]);
  assert.deepEqual(stock.views.purchases(true, p.purchase.id).map((r) => r.lines[0].receivedQuantity), ['400']);
  assert.equal(stock.views.movements({ itemId: f.raw.id }).length, 1);
  assert.deepEqual(stock.views.movements({}, { withoutItems: [f.raw.id] }).map((m) => m.item_id), [f.finished.id]);
  assert.deepEqual(stock.views.skippedItems(), []);
  assert.equal(stock.movementCount({ kind: 'raw' }, { inbound: true }), 1);
  assert.equal(stock.movementCount({ kind: 'raw' }, { inbound: true, sourceKinds: ['manual'] }), 0);
});

test('没到齐的订货单：部分到货的在，到齐就不在了；产品的成品库存品', () => {
  const f = flowFixture();
  const p = orderedPurchase(f, actor, ['1000']);
  p.receive('400', '虚构送货单-04');
  assert.deepEqual(operationsForOverview.openBatches(f.store).map((b) => b.purchases[0].id), [p.purchase.id]);
  p.receive('600', '虚构送货单-05');
  assert.deepEqual(operationsForOverview.openBatches(f.store), []);
  assert.deepEqual(operationsForOverview.finishedIdsOfProducts(f.store, [f.product.id]), [f.finished.id]);
  assert.deepEqual(operationsForOverview.finishedIdsOfProducts(f.store, []), []);
});

test('今天要到：截止日到了还没到齐的段，逾期的在前；到齐的、日期待定的、以后的不列', () => {
  const seg = (dueDate: string | null, remainingUnits: number) => ({ dueDate, remainingUnits });
  const batches = [
    { id: 2, number: 'DG-乙', supplierName: '虚构乙', rows: [{ name: '纸板乙', unit: '张', schedule: [seg('2026-11-05', 100_000), seg('2026-11-20', 50_000)] }] },
    { id: 1, number: 'DG-甲', supplierName: '虚构甲', rows: [{ name: '纸板甲', unit: '张', schedule: [seg('2026-11-01', 0), seg('2026-11-03', 30_000), seg(null, 10_000)] }] },
  ];
  assert.deepEqual(
    operationsForOverview.dueSegments(batches, '2026-11-05').map((s) => [s.batchId, s.dueDate, s.overdue]),
    [[1, '2026-11-03', true], [2, '2026-11-05', false]],
  );
});
