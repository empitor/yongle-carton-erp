// 插座 operationsForOverview 的验收测试：订单和采购单的关联、采购单张数和编号、结余为 0 的原材料这一组
// （插座在 modules/operations/server/sockets/operations-for-overview.ts）。只经出口拿插座值；真实服务建档、下采购单、到货（虚构数据、内存库）。
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { operationsForOverview as reads } from '../../server/index.js';
import { purchaseLinksFixture } from '../../../../tests/support/purchase-links-fixture.js';
import { flowFixture } from '../../../../tests/support/flow-fixture.js';
import { checkRelatedPurchaseIds } from './shared-reads-checks.js';

test('有关的采购单：按订单、供应商、库存品、编号都找得到', () => {
  checkRelatedPurchaseIds(reads.relatedPurchaseIds);
});

test('订单和采购单：明细挂的订单都算关联，按订单、采购单圈', () => {
  const f = purchaseLinksFixture();
  const pairs = (rows: { purchase_id: number; order_id: number }[]) => rows.map((r) => [r.purchase_id, r.order_id]);
  assert.deepEqual(pairs(reads.purchaseOrderLinks(f.store.db)), [[f.purchase.id, f.a.id], [f.purchase.id, f.b.id]]);
  assert.deepEqual(pairs(reads.purchaseOrderLinks(f.store.db, { orderIds: [f.b.id] })), [[f.purchase.id, f.b.id]]);
  assert.deepEqual(pairs(reads.purchaseOrderLinks(f.store.db, { purchaseIds: [] })), []);
});

test('今日页和经营概况：按状态数采购单，待订货的算没到齐，下单日期在段里的都要', () => {
  const f = purchaseLinksFixture();
  assert.equal(reads.countPurchases(f.store, { status: '待订货', includeArchived: false }), 1);
  assert.equal(reads.countPurchases(f.store, { status: '已订货', includeArchived: true }), 0);
  assert.deepEqual(reads.openPurchaseIds(f.store, '2026-11-30'), [f.purchase.id]);
  assert.deepEqual(reads.periodPurchaseIds(f.store, { start: '2026-11-01', end: '2026-11-30' }), { current: [f.purchase.id], archived: [] });
  assert.deepEqual(reads.periodPurchaseIds(f.store, {}).current, [f.purchase.id]);
});

test('结余为 0 的原材料：到过货的不算，没流水的算', () => {
  const f = flowFixture();
  const empty = f.base.raw({ name: '虚构空纸板' });
  assert.deepEqual(reads.emptyRawIds(f.store).sort(), [f.raw.id, empty.id].sort());
  f.arrive('虚构送货单-02', '10');
  assert.deepEqual(reads.emptyRawIds(f.store), [empty.id]);
});
