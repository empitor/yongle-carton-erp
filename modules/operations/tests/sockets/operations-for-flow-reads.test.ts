// 插座 operationsForFlow 的验收测试：按库读的采购明细、订货单成员、版本号、来源流水这一组（插座在 modules/operations/server/sockets/operations-for-flow.ts）。
// 只经出口拿插座值；真实服务建档、下采购单、登记到货、领料完工、出库和盘点（虚构数据、内存库）。
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { randomUUID } from 'node:crypto';
import { operationsForFlow as reads } from '../../server/index.js';
import { rawStockKey } from '../../shared/index.js';
import { actor } from '../../../../tests/support/actor-fixture.js';
import { purchaseLinksFixture } from '../../../../tests/support/purchase-links-fixture.js';
import { businessFixture, flowFixture } from '../../../../tests/support/flow-fixture.js';
import { orderedPurchase } from '../../../../tests/support/receive-fixture.js';
import { checkBatchNumbers, checkPurchaseLines, checkRelatedPurchaseIds, checkSupplierNames } from './shared-reads-checks.js';

test('几家都有的读法：供应商名、采购明细、订货单号、有关的采购单', () => {
  checkSupplierNames(reads.supplierNames);
  checkPurchaseLines(reads.purchaseLines);
  checkBatchNumbers(reads.batchNumbers);
  checkRelatedPurchaseIds(reads.relatedPurchaseIds);
});

test('库存品摘要：这几个库存品和这几种产品的成品库存的版本、种类', () => {
  const f = flowFixture();
  const digest = reads.stockDigestRows(f.store.db, [f.raw.id], [f.product.id]);
  assert.deepEqual(digest.map((r) => [r.id, r.kind, r.product_id]), [[f.raw.id, 'raw', null], [f.finished.id, 'finished', f.product.id]]);
});

test('采购明细的原文、挂的库存品和订单：按明细编号或按采购单', () => {
  const f = purchaseLinksFixture();
  const [first, second] = f.purchase.lines;
  const docs = reads.purchaseLineDocuments(f.store.db, [second.id, first.id]);
  assert.deepEqual(docs.map((d) => [d.id, d.purchase_id, d.quantity_units]), [[first.id, f.purchase.id, 300000], [second.id, f.purchase.id, 200000]]);
  assert.match(docs[0].document, /虚构纸板A/);
  const links = [[first.id, f.item.id, f.purchase.id, f.a.id], [second.id, f.item.id, f.purchase.id, f.b.id]];
  const shape = (r: { id: number; stock_item_id: number | null; purchase_id: number; customer_order_id: number | null }) =>
    [r.id, r.stock_item_id, r.purchase_id, r.customer_order_id];
  assert.deepEqual(reads.purchaseLineLinks(f.store.db, { lineIds: [first.id, second.id] }).map(shape), links);
  assert.deepEqual(reads.purchaseLineLinks(f.store.db, { purchaseIds: [f.purchase.id] }).map(shape), links);
});

test('到货以后：明细的已到货、订货单里的采购单、库存品的版本', () => {
  const f = flowFixture();
  const p = orderedPurchase(f, actor, ['1000']);
  p.receive('400', '虚构送货单-01');
  const lineId = p.purchase.lines[0].id;
  assert.deepEqual(reads.purchaseLineReceived(f.store.db, [p.purchase.id]).map((r) => [r.id, r.purchase_id, r.received_units]), [[lineId, p.purchase.id, 400000]]);
  assert.ok(reads.purchaseLineReceived(f.store.db).some((r) => r.id === lineId));
  assert.deepEqual(reads.purchaseLineReceived(f.store.db, []), []);
  assert.deepEqual(reads.batchMembers(f.store.db, [p.batch().id]), [{ batch_id: p.batch().id, purchase_id: p.purchase.id }]);
  assert.deepEqual(reads.batchMembers(f.store.db, []), []);
  const raw = f.ops.items(true, f.raw.id)[0];
  assert.deepEqual(reads.versionsFor(f.store.db, 'stock_items', [f.raw.id]), [{ id: f.raw.id, version: raw.version }]);
  assert.deepEqual(reads.versionsFor(f.store.db, 'suppliers', [f.supplier.id]).map((r) => r.id), [f.supplier.id]);
  assert.deepEqual(reads.versionsFor(f.store.db, 'purchases', []), []);
  assert.deepEqual(reads.stockVersionForRaw(f.store.db, rawStockKey(raw)), { id: f.raw.id, version: raw.version });
  assert.equal(reads.stockVersionForRaw(f.store.db, '没有这种纸板'), undefined);
});

test('按来源读流水、按库存品合计；最近的出库备注', () => {
  const f = businessFixture();
  const arrived = f.arrival('100');
  const made = f.production(f.task('50').id, '20');
  const move = (action: 'out' | 'adjust', quantity: string, notes: string) =>
    f.ops.move(
      f.raw.id,
      { expectedVersion: f.ops.items(true, f.raw.id)[0].version, requestId: randomUUID(), action, quantity, date: '2026-10-28', notes, acknowledged: true },
      f.actor,
    );
  move('out', '2', '虚构领用');
  move('adjust', '80', '虚构盘点');
  const db = f.store.db;
  const arrivals = reads.sourceMovements(db, { kinds: ['flow_arrival'], ids: [String(arrived.id)] });
  assert.deepEqual(arrivals.map((m) => [m.item_id, m.delta_units, m.action]), [[f.raw.id, 100000, arrivals[0].action]]);
  assert.deepEqual(reads.sourceMovements(db, { kinds: [], ids: [String(arrived.id)] }), []);
  assert.deepEqual([...reads.sourceTotals(db, 'flow_production', String(made.id))], [[f.raw.id, -10000], [f.finished.id, 20000]]);
  assert.deepEqual(reads.recentOutboundNotes(db, f.raw.id).slice(0, 2), ['虚构盘点', '虚构领用'], '盘亏也是出库，新的在前');
});
