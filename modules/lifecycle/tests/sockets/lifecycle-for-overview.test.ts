// 插座 lifecycleForOverview：删除归档交给业务总览服务端的（记录详情的上下文按类型读档案）。
// 重写删除归档时靠这些测试判断插座有没有接对。全部是虚构数据，只用内存库。
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { lifecycleForOverview } from '../../server/index.js';
import { actor } from '../../../../tests/support/actor-fixture.js';
import { businessBase } from '../../../../tests/support/business-base-fixture.js';

test('businessRecords：按类型读这几条，归档的说了才读，空编号不读', () => {
  const base = businessBase(actor);
  try {
    const product = base.product({ name: '虚构总览纸箱' });
    const supplier = base.supplier({ name: '虚构总览供应商' });
    assert.deepEqual(lifecycleForOverview.businessRecords(base.store, 'products', [product.id], true).map((r) => r.name), ['虚构总览纸箱']);
    assert.deepEqual(lifecycleForOverview.businessRecords(base.store, 'suppliers', [supplier.id]).map((r) => r.id), [supplier.id]);
    assert.deepEqual(lifecycleForOverview.businessRecords(base.store, 'products', []), []);
    base.store.markArchived('products', product.id, actor.id);
    assert.deepEqual(lifecycleForOverview.businessRecords(base.store, 'products', [product.id]), []);
    assert.equal(lifecycleForOverview.businessRecords(base.store, 'products', [product.id], true).length, 1);
  } finally {
    base.store.close();
  }
});
