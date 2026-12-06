// 插座 lifecycleRegistry：删除归档留给业务模块的登记口子（记录读法、归档拦截、库存删除预览、影响清单标记）。
// 业务模块加载后都登记过了：同一样再登记报错不盖掉；新登记的归档拦截按 order 参与归档。
// 重写删除归档时靠这些测试判断插座有没有接对。全部是虚构数据，只用内存库。
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { lifecycleForAdmin, lifecycleRegistry } from '../../server/index.js';
import { localAdministratorActor } from '../../../core/server/index.js';
import { pageActor } from '../../../../tests/support/actor-fixture.js';
import { businessBase } from '../../../../tests/support/business-base-fixture.js';

const owner = localAdministratorActor(
  pageActor({ id: 'lifecycle-registry-owner', name: '虚构维护', role: 'super_admin', permissions: ['business:edit'], superAdminMode: true, superAdminUntil: Date.now() + 3600000 }),
);

test('registerReader：客户的读法客户产品订单已登记，再登记报错，读还走原来的', () => {
  const base = businessBase(owner);
  try {
    const customer = base.customer({ name: '虚构登记客户' });
    assert.throws(() => lifecycleRegistry.registerReader('采购库存', 'customers', () => []), /已由客户产品订单登记/);
    assert.deepEqual(lifecycleForAdmin.businessRecords(base.store, 'customers', [customer.id]).map((r) => r.id), [customer.id]);
  } finally {
    base.store.close();
  }
});

test('registerArchiveBlocker：登记的拦截参与归档，说明照原样交回；同一模块同一类同一 order 再登记报错', () => {
  const base = businessBase(owner);
  try {
    const check = (_store: unknown, _id: number, row: { name: string }) => (row.name === '虚构拦下客户' ? '虚构拦截说明' : null);
    lifecycleRegistry.registerArchiveBlocker({ module: '客户产品订单', entity: 'customers', order: 990, check });
    assert.throws(() => lifecycleRegistry.registerArchiveBlocker({ module: '客户产品订单', entity: 'customers', order: 990, check }), /已经登记过/);
    const stopped = base.customer({ name: '虚构拦下客户' });
    const passed = base.customer({ name: '虚构放行客户' });
    const archive = (c: { id: number; version: number }) =>
      lifecycleForAdmin.changeLifecycle(base.store, 'customers', { action: 'archive', items: [{ id: c.id, version: c.version }] }, owner).results[0];
    const result = archive(stopped);
    assert.equal(result.success, false);
    assert.match(result.message ?? '', /^虚构拦截说明/);
    assert.equal(archive(passed).success, true);
  } finally {
    base.store.close();
  }
});

test('registerInventoryDeletion：库存模块已登记过，再登记报错', () => {
  businessBase(owner).store.close();
  assert.throws(() => lifecycleRegistry.registerInventoryDeletion({ digest: () => [], figures: () => ({ own: 0, ownItems: 0, choice: 0, kept: 0, choiceSources: [] }) }), /已登记/);
});

test('registerImpactDisplay：一张表只许登记一次', () => {
  const display = () => ({});
  lifecycleRegistry.registerImpactDisplay({ fictional_registry_table: display });
  assert.throws(() => lifecycleRegistry.registerImpactDisplay({ fictional_registry_table: display }), /已经登记/);
});
