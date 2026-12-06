// 插座 operationsForFlow 的 stock(store)、batches(store)：单据流转登记到货、完工入库、核对订货单时用的库存和订货单读写。
// 重写采购库存时靠这些测试判断插座有没有接对。只经出口拿插座值；全部是虚构数据、内存库。
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { operationsForFlow } from '../../server/index.js';
import { actor } from '../../../../tests/support/actor-fixture.js';
import { flowFixture } from '../../../../tests/support/flow-fixture.js';
import { orderedPurchase } from '../../../../tests/support/receive-fixture.js';
import { must } from '../../../../tests/support/read-result.js';

/** 到货明细里的原材料内容（rawStockFor 收的） */
type ArrivalItem = Parameters<ReturnType<typeof operationsForFlow.stock>['rawStockFor']>[0];

test('stock：库存品、结余、采购单、供应商名，成品库存按产品找或建，原材料按内容找或建', () => {
  const f = flowFixture();
  const stock = operationsForFlow.stock(f.store);
  f.stockIn('10');
  assert.deepEqual(stock.items(true, f.raw.id).map((i) => i.name), [f.raw.name]);
  assert.equal(stock.balance(f.finished.id), 10000);
  assert.equal(must(stock.productStock(f.product.id), '成品库存').id, f.finished.id);
  assert.equal(stock.supplierName(f.supplier.id), f.supplier.name);
  assert.equal(stock.supplierName(999999), undefined);
  const found = stock.finishedStockFor(f.product.id, actor);
  assert.deepEqual([found.item.id, found.created, found.restored], [f.finished.id, false, false]);
  assert.throws(() => stock.finishedStockFor(f.product.id, actor, f.raw.id));
  const { name, unit, specification, length, width, height, dimensionUnit, material, flute, notes } = f.raw;
  const raw: ArrivalItem = { name, unit, specification, length, width, height, dimensionUnit, material, flute, notes };
  assert.equal(must(stock.rawStockMatch(raw), '原材料').id, f.raw.id);
  assert.equal(stock.rawStockFor(raw, actor).id, f.raw.id);
  const made: ArrivalItem = { ...raw, name: '虚构新纸板', length: 1234, width: 567 };
  assert.equal(stock.rawStockMatch(made), null);
  const created = stock.rawStockFor(made, actor);
  assert.equal(must(stock.rawStockMatch(made), '新建的原材料').id, created.id);
  assert.equal(stock.stockItemBatches(f.finished.id).stockItemId, f.finished.id);
  assert.deepEqual(stock.views.items(false, f.finished.id).map((i) => i.id), [f.finished.id]);
});

test('stock 的采购单视图、batches 的订货单读法：采购单在哪份订货单、订货单里有哪些采购单、合并前的明细', () => {
  const f = flowFixture();
  const p = orderedPurchase(f, actor, ['1000']);
  const stock = operationsForFlow.stock(f.store);
  const batches = operationsForFlow.batches(f.store);
  assert.deepEqual(stock.purchases(true, p.purchase.id).map((r) => r.id), [p.purchase.id]);
  assert.deepEqual(stock.views.purchases(true, p.purchase.id).map((r) => r.id), [p.purchase.id]);
  const batchId = must(batches.batchIdOf(p.purchase.id), '订货单');
  assert.equal(batches.has(batchId), true);
  assert.equal(batches.has(999999), false);
  assert.equal(batches.head(999999), undefined);
  assert.equal(must(batches.head(batchId), '订货单').supplier_id, f.supplier.id);
  assert.deepEqual(batches.memberIds(batchId), [p.purchase.id]);
  assert.equal(batches.ensureFor(p.purchase.id, actor).id, batchId);
  assert.deepEqual(stock.views.batch(batchId).purchases.map((r) => r.id), [p.purchase.id]);
  const lines = batches.sourceLines(stock.purchases(true, p.purchase.id));
  assert.deepEqual(lines.map((l) => l.purchaseId), [p.purchase.id]);
});
