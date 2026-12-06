// 插座 operationsReads 的验收测试：供应商、采购单和明细、订货单、库存品版本这一组（插座在 modules/operations/server/sockets/operations-reads.ts）。
// 只经出口拿插座值；真实服务建档、下采购单、登记到货（虚构数据、内存库）。
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { operationsReads as reads } from '../../server/index.js';
import { rawStockKey } from '../../shared/index.js';
import { actor } from '../../../../tests/support/actor-fixture.js';
import { purchaseLinksFixture } from '../../../../tests/support/purchase-links-fixture.js';
import { flowFixture } from '../../../../tests/support/flow-fixture.js';
import { orderedPurchase } from '../../../../tests/support/receive-fixture.js';
import { must } from '../../../../tests/support/read-result.js';

test('供应商：按编号读名称（找不到的不在里面），没归档的供应商新的在前', () => {
  const f = purchaseLinksFixture();
  const other = f.ops.saveSupplier({ name: '虚构第二纸板厂' }, actor);
  assert.deepEqual([...reads.supplierNames(f.store.db, [f.supplier.id, 999])], [[f.supplier.id, '虚构春芳纸板厂']]);
  assert.deepEqual([...reads.supplierNames(f.store.db, [String(other.id)])], [[String(other.id), '虚构第二纸板厂']]);
  assert.deepEqual(reads.supplierOptions(f.store.db).map((s) => s.name), ['虚构第二纸板厂', '虚构春芳纸板厂']);
});

test('采购明细：所在采购单、数量、内容和金额；原文、挂的库存品和订单；按供应商名找采购单', () => {
  const f = purchaseLinksFixture();
  const [first, second] = f.purchase.lines;
  const line = must(reads.purchaseLines(f.store.db, [first.id]).get(first.id), '采购明细');
  assert.deepEqual([line.purchaseId, line.purchaseNumber, line.quantityUnits, line.item.name, line.amount],
    [f.purchase.id, f.purchase.number, 300000, '虚构纸板A', '360']);
  assert.equal(reads.purchaseLines(f.store.db, []).size, 0);
  const docs = reads.purchaseLineDocuments(f.store.db, [second.id, first.id]);
  assert.deepEqual(docs.map((d) => [d.id, d.purchase_id, d.quantity_units]), [[first.id, f.purchase.id, 300000], [second.id, f.purchase.id, 200000]]);
  assert.match(docs[0].document, /虚构纸板A/);
  const links = [[first.id, f.item.id, f.purchase.id, f.a.id], [second.id, f.item.id, f.purchase.id, f.b.id]];
  const shape = (r: { id: number; stock_item_id: number | null; purchase_id: number; customer_order_id: number | null }) =>
    [r.id, r.stock_item_id, r.purchase_id, r.customer_order_id];
  assert.deepEqual(reads.purchaseLineLinks(f.store.db, { lineIds: [first.id, second.id] }).map(shape), links);
  assert.deepEqual(reads.purchaseLineLinks(f.store.db, { purchaseIds: [f.purchase.id] }).map(shape), links);
  assert.deepEqual(reads.purchaseIdsBySupplierName(f.store.db, '春芳'), [f.purchase.id]);
  assert.deepEqual(reads.purchaseIdsBySupplierName(f.store.db, '没有这家'), []);
});

test('订单和采购单：明细挂的订单都算关联；有关的采购单按订单、供应商、库存品、编号都找得到', () => {
  const f = purchaseLinksFixture();
  const pairs = (rows: { purchase_id: number; order_id: number }[]) => rows.map((r) => [r.purchase_id, r.order_id]);
  assert.deepEqual(pairs(reads.purchaseOrderLinks(f.store.db)), [[f.purchase.id, f.a.id], [f.purchase.id, f.b.id]]);
  assert.deepEqual(pairs(reads.purchaseOrderLinks(f.store.db, { orderIds: [f.b.id] })), [[f.purchase.id, f.b.id]]);
  assert.deepEqual(pairs(reads.purchaseOrderLinks(f.store.db, { purchaseIds: [] })), []);
  assert.deepEqual(reads.relatedPurchaseIds(f.store.db, { orderIds: [f.a.id] }), [f.purchase.id]);
  assert.deepEqual(reads.relatedPurchaseIds(f.store.db, { orderIds: [], supplierId: f.supplier.id }), [f.purchase.id]);
  assert.deepEqual(reads.relatedPurchaseIds(f.store.db, { orderIds: [], stockId: f.item.id }), [f.purchase.id]);
  assert.deepEqual(reads.relatedPurchaseIds(f.store.db, { orderIds: [], purchaseId: f.purchase.id }), [f.purchase.id]);
  assert.deepEqual(reads.relatedPurchaseIds(f.store.db, { orderIds: [], supplierId: 999 }), []);
});

test('今日页和经营概况：按状态数采购单，待订货的算没到齐，下单日期在段里的都要', () => {
  const f = purchaseLinksFixture();
  assert.equal(reads.countPurchases(f.store, { status: '待订货', includeArchived: false }), 1);
  assert.equal(reads.countPurchases(f.store, { status: '已订货', includeArchived: true }), 0);
  assert.deepEqual(reads.openPurchaseIds(f.store, '2026-11-30'), [f.purchase.id]);
  assert.deepEqual(reads.periodPurchaseIds(f.store, { start: '2026-11-01', end: '2026-11-30' }), { current: [f.purchase.id], archived: [] });
  assert.deepEqual(reads.periodPurchaseIds(f.store, {}).current, [f.purchase.id]);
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
  const digest = reads.stockDigestRows(f.store.db, [f.raw.id], [f.product.id]);
  assert.deepEqual(digest.map((r) => [r.id, r.kind, r.product_id]), [[f.raw.id, 'raw', null], [f.finished.id, 'finished', f.product.id]]);
});

test('结余为 0 的原材料：到过货的不算，没流水的算', () => {
  const f = flowFixture();
  const empty = f.base.raw({ name: '虚构空纸板' });
  assert.deepEqual(reads.emptyRawIds(f.store).sort(), [f.raw.id, empty.id].sort());
  f.arrive('虚构送货单-02', '10');
  assert.deepEqual(reads.emptyRawIds(f.store), [empty.id]);
});
