// 几家插座都有的读法（形状在 modules/operations/server/sockets/shared-reads.ts）怎么验：各插座的验收测试把自己的成员传进来，
// 每家都按同一套断言跑一遍。真实服务建档、下采购单（虚构数据、内存库）。
import assert from 'node:assert/strict';
import type { operationsForFlow, operationsForOverview } from '../../server/index.js';
import { actor } from '../../../../tests/support/actor-fixture.js';
import { purchaseLinksFixture } from '../../../../tests/support/purchase-links-fixture.js';
import { flowFixture } from '../../../../tests/support/flow-fixture.js';
import { orderedPurchase } from '../../../../tests/support/receive-fixture.js';
import { must } from '../../../../tests/support/read-result.js';

// 共用读法的形状各家插座是同一份，这里经出口借有它的插座的类型取
type Reads = typeof operationsForFlow;

/** 订货单号：订货单编号对单号；空列表回空的 */
export function checkBatchNumbers(batchNumbers: Reads['batchNumbers']) {
  const f = flowFixture();
  const batch = orderedPurchase(f, actor, ['1000']).batch();
  assert.deepEqual([...batchNumbers(f.store, [batch.id])], [[batch.id, batch.number]]);
  assert.equal(batchNumbers(f.store, []).size, 0);
}

/** 供应商名称：按编号读（找不到的不在里面），键照给的 */
export function checkSupplierNames(supplierNames: Reads['supplierNames']) {
  const f = purchaseLinksFixture();
  const other = f.ops.saveSupplier({ name: '虚构第二纸板厂' }, actor);
  assert.deepEqual([...supplierNames(f.store.db, [f.supplier.id, 999])], [[f.supplier.id, '虚构春芳纸板厂']]);
  assert.deepEqual([...supplierNames(f.store.db, [String(other.id)])], [[String(other.id), '虚构第二纸板厂']]);
}

/** 采购明细：所在采购单、数量、内容和金额；空列表回空的 */
export function checkPurchaseLines(purchaseLines: Reads['purchaseLines']) {
  const f = purchaseLinksFixture();
  const [first] = f.purchase.lines;
  const line = must(purchaseLines(f.store.db, [first.id]).get(first.id), '采购明细');
  assert.deepEqual([line.purchaseId, line.purchaseNumber, line.quantityUnits, line.item.name, line.amount],
    [f.purchase.id, f.purchase.number, 300000, '虚构纸板A', '360']);
  assert.equal(purchaseLines(f.store.db, []).size, 0);
}

/** 有关的采购单：按订单、供应商、库存品、编号都找得到 */
export function checkRelatedPurchaseIds(relatedPurchaseIds: (typeof operationsForOverview)['relatedPurchaseIds']) {
  const f = purchaseLinksFixture();
  assert.deepEqual(relatedPurchaseIds(f.store.db, { orderIds: [f.a.id] }), [f.purchase.id]);
  assert.deepEqual(relatedPurchaseIds(f.store.db, { orderIds: [], supplierId: f.supplier.id }), [f.purchase.id]);
  assert.deepEqual(relatedPurchaseIds(f.store.db, { orderIds: [], stockId: f.item.id }), [f.purchase.id]);
  assert.deepEqual(relatedPurchaseIds(f.store.db, { orderIds: [], purchaseId: f.purchase.id }), [f.purchase.id]);
  assert.deepEqual(relatedPurchaseIds(f.store.db, { orderIds: [], supplierId: 999 }), []);
}

/** 库存品摘要：这几个库存品和这几种产品的成品库存的版本、种类 */
export function checkStockDigestRows(stockDigestRows: (typeof operationsForFlow)['stockDigestRows']) {
  const f = flowFixture();
  const digest = stockDigestRows(f.store.db, [f.raw.id], [f.product.id]);
  assert.deepEqual(digest.map((r) => [r.id, r.kind, r.product_id]), [[f.raw.id, 'raw', null], [f.finished.id, 'finished', f.product.id]]);
}
