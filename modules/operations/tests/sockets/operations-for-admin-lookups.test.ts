// 插座 operationsForAdmin 的查用法和单号这一组：库存品用过没有（数据管理的库存品列表据此锁种类和产品）、订货单号、按供应商名搜采购单。
// 重写采购库存时靠这些测试判断插座有没有接对。只经出口拿插座值；全部是虚构数据、内存库。
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { operationsForAdmin } from '../../server/index.js';
import { actor } from '../../../../tests/support/actor-fixture.js';
import { flowFixture } from '../../../../tests/support/flow-fixture.js';
import { orderedPurchase } from '../../../../tests/support/receive-fixture.js';
import { purchaseLinksFixture } from '../../../../tests/support/purchase-links-fixture.js';
import { checkPurchaseLines, checkRelatedPurchaseIds, checkStockDigestRows, checkSupplierNames } from './shared-reads-checks.js';

test('usages：有流水的是 moved，只被采购明细引用的是 referenced，没用过的不回', () => {
  const f = flowFixture();
  const unused = operationsForAdmin.entries(f.store).saveItem({ name: '虚构没用过的纸板', kind: 'raw', unit: '张' }, actor);
  const referenced = operationsForAdmin.entries(f.store).saveItem({ name: '虚构只订过的纸板', kind: 'raw', unit: '张' }, actor);
  orderedPurchase(f, actor, [[referenced, '10']]);
  f.stockIn('3');
  const usage = operationsForAdmin.stock(f.store).usages([f.finished.id, referenced.id, unused.id]);
  assert.deepEqual([...usage], [[f.finished.id, 'moved'], [referenced.id, 'referenced']]);
  assert.deepEqual([...operationsForAdmin.stock(f.store).usages([])], []);
});

test('batchNumbers：订货单编号对单号；空列表回空的', () => {
  const f = flowFixture();
  const p = orderedPurchase(f, actor, ['1000']);
  const batch = p.batch();
  assert.deepEqual([...operationsForAdmin.batchNumbers(f.store, [batch.id])], [[batch.id, batch.number]]);
  assert.equal(operationsForAdmin.batchNumbers(f.store, []).size, 0);
});

test('purchaseIdsBySupplierName：采购单上存的供应商名有这段文字的；没有的回空', () => {
  const f = purchaseLinksFixture();
  assert.deepEqual(operationsForAdmin.purchaseIdsBySupplierName(f.store.db, '春芳'), [f.purchase.id]);
  assert.deepEqual(operationsForAdmin.purchaseIdsBySupplierName(f.store.db, '没有这家'), []);
});

test('几家都有的读法：供应商名、采购明细、有关的采购单、库存品摘要', () => {
  checkSupplierNames(operationsForAdmin.supplierNames);
  checkPurchaseLines(operationsForAdmin.purchaseLines);
  checkRelatedPurchaseIds(operationsForAdmin.relatedPurchaseIds);
  checkStockDigestRows(operationsForAdmin.stockDigestRows);
});
