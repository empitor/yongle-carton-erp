// 插座 operationsForFinanceFacts 的验收测试：供应商名和选项、采购明细这一组（插座在 modules/operations/server/sockets/operations-for-finance-facts.ts）。
// 只经出口拿插座值；真实服务建档、下采购单（虚构数据、内存库）。
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { operationsForFinanceFacts as reads } from '../../server/index.js';
import { actor } from '../../../../tests/support/actor-fixture.js';
import { purchaseLinksFixture } from '../../../../tests/support/purchase-links-fixture.js';
import { checkPurchaseLines, checkSupplierNames } from './shared-reads-checks.js';

test('供应商：按编号读名称，没归档的供应商新的在前', () => {
  checkSupplierNames(reads.supplierNames);
  const f = purchaseLinksFixture();
  f.ops.saveSupplier({ name: '虚构第二纸板厂' }, actor);
  assert.deepEqual(reads.supplierOptions(f.store.db).map((s) => s.name), ['虚构第二纸板厂', '虚构春芳纸板厂']);
});

test('采购明细：所在采购单、数量、内容和金额', () => {
  checkPurchaseLines(reads.purchaseLines);
});
