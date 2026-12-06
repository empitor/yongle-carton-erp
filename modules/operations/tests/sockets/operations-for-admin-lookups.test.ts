// 插座 operationsForAdmin 交给数据管理接给别家适配的几样：金额合计（客户产品订单的订单汇总要）、订货单号、供应商名、采购明细
// （单据流转给单据补名称要）。重写采购库存时靠这些测试判断插座有没有接对。只经出口拿插座值；全部是虚构数据、内存库。
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { operationsForAdmin } from '../../server/index.js';
import { actor } from '../../../../tests/support/actor-fixture.js';
import { flowFixture } from '../../../../tests/support/flow-fixture.js';
import { orderedPurchase } from '../../../../tests/support/receive-fixture.js';
import { checkPurchaseLines, checkSupplierNames } from './shared-reads-checks.js';

test('sumMoney：金额文字精确相加；有一个没定价合计就是 null', () => {
  assert.equal(operationsForAdmin.sumMoney(['1.25', '2.005']), '3.2550000', '按金额的统一写法给');
  assert.equal(operationsForAdmin.sumMoney(['1', null]), null);
});

test('batchNumbers：订货单编号对单号；空列表回空的', () => {
  const f = flowFixture();
  const p = orderedPurchase(f, actor, ['1000']);
  const batch = p.batch();
  assert.deepEqual([...operationsForAdmin.batchNumbers(f.store, [batch.id])], [[batch.id, batch.number]]);
  assert.equal(operationsForAdmin.batchNumbers(f.store, []).size, 0);
});

test('几家都有的读法：供应商名、采购明细', () => {
  checkSupplierNames(operationsForAdmin.supplierNames);
  checkPurchaseLines(operationsForAdmin.purchaseLines);
});
