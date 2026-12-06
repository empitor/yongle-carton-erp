// 插座 operationsForFlow 的登记口子（registerFlow）：单据流转启动时登记采购库存要的单据钩子，只许登记一次。重写采购库存时靠这条判断插座有没有接对。
// 只经出口拿插座值；全部是虚构数据、内存库。
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { AppError } from '../../../core/server/index.js';
import { operationsForFlow } from '../../server/index.js';
import { flowFixture } from '../../../../tests/support/flow-fixture.js';

test('单据流转已登记过：再登记报 500，原钩子照常用（库存品的已占用读得出）', () => {
  const f = flowFixture();
  try {
    const hook = () => assert.fail('重复登记覆盖了原钩子');
    assert.throws(
      () => operationsForFlow.registerFlow({
        purchaseArrivals: hook, reservedUnits: hook, purchaseReferenced: hook, referencedStock: hook, batchArrivals: hook,
        batchHasArrivals: hook, documentNumbers: hook, productionFacts: hook, detachPurchaseLines: hook, alignStock: hook,
        registerArrival: hook,
      }),
      (error) => error instanceof AppError && error.status === 500 && error.message === '单据流转模块已登记采购库存钩子。',
    );
    assert.equal(f.ops.views.items(true, f.raw.id)[0].reservedUnits, 0);
  } finally {
    f.store.close();
  }
});
