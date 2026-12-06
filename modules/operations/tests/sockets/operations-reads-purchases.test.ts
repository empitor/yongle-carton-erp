// 插座 operationsReads 的验收测试：供应商、采购明细、有关的采购单、库存品摘要这一组（插座在 modules/operations/server/sockets/operations-reads.ts）。
// 只经出口拿插座值；真实服务建档、下采购单、登记到货（虚构数据、内存库）。
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { operationsReads as reads } from '../../server/index.js';
import { actor } from '../../../../tests/support/actor-fixture.js';
import { purchaseLinksFixture } from '../../../../tests/support/purchase-links-fixture.js';
import { flowFixture } from '../../../../tests/support/flow-fixture.js';
import { must } from '../../../../tests/support/read-result.js';

test('供应商：按编号读名称（找不到的不在里面），没归档的供应商新的在前', () => {
  const f = purchaseLinksFixture();
  const other = f.ops.saveSupplier({ name: '虚构第二纸板厂' }, actor);
  assert.deepEqual([...reads.supplierNames(f.store.db, [f.supplier.id, 999])], [[f.supplier.id, '虚构春芳纸板厂']]);
  assert.deepEqual([...reads.supplierNames(f.store.db, [String(other.id)])], [[String(other.id), '虚构第二纸板厂']]);
  assert.deepEqual(reads.supplierOptions(f.store.db).map((s) => s.name), ['虚构第二纸板厂', '虚构春芳纸板厂']);
});

test('采购明细：所在采购单、数量、内容和金额', () => {
  const f = purchaseLinksFixture();
  const [first] = f.purchase.lines;
  const line = must(reads.purchaseLines(f.store.db, [first.id]).get(first.id), '采购明细');
  assert.deepEqual([line.purchaseId, line.purchaseNumber, line.quantityUnits, line.item.name, line.amount],
    [f.purchase.id, f.purchase.number, 300000, '虚构纸板A', '360']);
  assert.equal(reads.purchaseLines(f.store.db, []).size, 0);
});

test('有关的采购单：按订单、供应商、库存品、编号都找得到', () => {
  const f = purchaseLinksFixture();
  assert.deepEqual(reads.relatedPurchaseIds(f.store.db, { orderIds: [f.a.id] }), [f.purchase.id]);
  assert.deepEqual(reads.relatedPurchaseIds(f.store.db, { orderIds: [], supplierId: f.supplier.id }), [f.purchase.id]);
  assert.deepEqual(reads.relatedPurchaseIds(f.store.db, { orderIds: [], stockId: f.item.id }), [f.purchase.id]);
  assert.deepEqual(reads.relatedPurchaseIds(f.store.db, { orderIds: [], purchaseId: f.purchase.id }), [f.purchase.id]);
  assert.deepEqual(reads.relatedPurchaseIds(f.store.db, { orderIds: [], supplierId: 999 }), []);
});

test('库存品摘要：这几个库存品和这几种产品的成品库存的版本、种类', () => {
  const f = flowFixture();
  const digest = reads.stockDigestRows(f.store.db, [f.raw.id], [f.product.id]);
  assert.deepEqual(digest.map((r) => [r.id, r.kind, r.product_id]), [[f.raw.id, 'raw', null], [f.finished.id, 'finished', f.product.id]]);
});
