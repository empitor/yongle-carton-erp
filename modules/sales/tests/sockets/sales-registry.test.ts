// 插座 salesRegistry：客户产品订单留给单据流转、采购库存的登记口子，和按厂区查所属客户。
// 两个模块加载后都登记过了，再登记报错不盖掉。重写客户产品订单时靠这些测试判断插座有没有接对。内存库、虚构数据。
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { salesRegistry } from '../../server/index.js';
import { actor } from '../../../../tests/support/actor-fixture.js';
import { businessBase } from '../../../../tests/support/business-base-fixture.js';

test('siteOwners：按厂区编号查所属客户，归档客户的厂区也查，没有的编号不在里面，空的不查', () => {
  const base = businessBase(actor);
  try {
    const customer = base.customer({ name: '虚构厂区客户', sites: [{ name: '虚构一厂', address: '虚构路 1 号', isDefault: true }] });
    const [site] = customer.sites;
    base.store.markArchived('customers', customer.id, actor.id);
    const owners = salesRegistry.siteOwners(base.store.db, [site.id, site.id + 99]);
    assert.deepEqual([...owners], [[site.id, customer.id]]);
    assert.equal(salesRegistry.siteOwners(base.store.db, []).size, 0);
  } finally {
    base.store.close();
  }
});

test('registerFlow、registerOperations：单据流转和采购库存加载时已登记，再登记报错', () => {
  businessBase(actor).store.close();
  const never = () => {
    throw new Error('虚构钩子不该被调到');
  };
  const flowHooks = {
    orderEditGuard: never, planOrderEdit: never, finishOrderEdit: never, refreshSavedOrder: never,
    pendingDeliveryNumbers: never, clearHistoricalDeliverySites: never, followCustomerEdits: never, shippedByLine: never,
  };
  assert.throws(() => salesRegistry.registerFlow(flowHooks), /单据流转模块已登记销售钩子/);
  assert.throws(() => salesRegistry.registerOperations({ syncFinishedStock: never, materialByOrder: never }), /采购库存模块已登记销售钩子/);
});
