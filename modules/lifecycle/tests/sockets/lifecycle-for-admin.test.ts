// 插座 lifecycleForAdmin：删除归档交给数据管理服务端的删除引擎（数据管理里给助手的删除命令、删除预览用）：
// 预览给范围摘要、影响清单和库存怎么变，按删除引擎的规则核对谁能删，按预览的范围删；按类型读档案，归档、恢复。
// 重写删除归档时靠这些测试判断插座有没有接对。全部是虚构数据，只用内存库。
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { test } from 'node:test';
import { localAdministratorActor } from '../../../core/server/index.js';
import { lifecycleForAdmin } from '../../server/index.js';
import { actor, pageActor } from '../../../../tests/support/actor-fixture.js';
import { businessBase } from '../../../../tests/support/business-base-fixture.js';
import { salesWrites } from '../../../../tests/support/sales-writes.js';

const owner = localAdministratorActor(
  pageActor({ id: 'lifecycle-owner', name: '虚构维护', role: 'super_admin', permissions: ['business:edit'], superAdminMode: true, superAdminUntil: Date.now() + 3600000 }),
);

test('deletions：预览列出要删的、给摘要和库存说法；没进超级管理员模式的不能删；按预览删掉', () => {
  const base = businessBase(owner);
  try {
    const customer = base.customer({ name: '虚构待删客户' });
    const engine = lifecycleForAdmin.deletions(base.store);
    const selection = { module: 'customers', items: [{ id: customer.id, version: customer.version }] };
    const preview = engine.preview(selection, owner);
    assert.equal(typeof preview.digest, 'string');
    assert.deepEqual(preview.impact.filter((r) => r.action === 'delete').map((r) => [r.table, Number(r.id)]), [['customers', customer.id]]);
    assert.equal(typeof preview.inventoryEffect, 'string');
    engine.deletionAccess(owner, selection);
    assert.throws(() => engine.deletionAccess(actor, selection), /超级管理员/);
    engine.delete({ ...selection, deletionDigest: preview.digest, requestId: randomUUID() }, owner, '虚构会话');
    assert.equal(salesWrites(base.store).customers().some((x) => x.id === customer.id), false);
  } finally {
    base.store.close();
  }
});

test('businessRecords：按类型读，给了编号只读这几条，空编号不读，归档的说了才读', () => {
  const base = businessBase(owner);
  try {
    const first = base.customer({ name: '虚构读取甲' });
    const second = base.customer({ name: '虚构读取乙' });
    assert.deepEqual(lifecycleForAdmin.businessRecords(base.store, 'customers', [first.id]).map((r) => r.name), ['虚构读取甲']);
    assert.deepEqual(lifecycleForAdmin.businessRecords(base.store, 'customers', []), []);
    assert.deepEqual(lifecycleForAdmin.businessRecords(base.store, 'customers').map((r) => r.id).sort(), [first.id, second.id].sort());
    base.store.markArchived('customers', second.id, owner.id);
    assert.deepEqual(lifecycleForAdmin.businessRecords(base.store, 'customers').map((r) => r.id), [first.id]);
    assert.deepEqual(lifecycleForAdmin.businessRecords(base.store, 'customers', [second.id], true).map((r) => r.id), [second.id]);
  } finally {
    base.store.close();
  }
});

test('changeLifecycle、archivedOrConflict：批量归档、恢复档案；有一条没办成整个 409，都办成原样返回', () => {
  const base = businessBase(owner);
  try {
    const customer = base.customer({ name: '虚构归档客户' });
    const archived = lifecycleForAdmin.changeLifecycle(base.store, 'customers', { action: 'archive', items: [{ id: customer.id, version: customer.version }] }, owner);
    assert.equal(archived.results[0].success, true);
    assert.equal(lifecycleForAdmin.archivedOrConflict(archived), archived);
    assert.deepEqual(lifecycleForAdmin.businessRecords(base.store, 'customers'), [], '归档了就不在默认读里');
    const order = base.order(base.customer({ name: '虚构没发货客户' }), [base.line(base.product({ name: '虚构没发货纸箱' }), 10)]);
    const blocked = lifecycleForAdmin.changeLifecycle(base.store, 'orders', { action: 'archive', items: [{ id: order.id, version: order.version }] }, owner);
    assert.equal(blocked.results[0].success, false, '登记的拦截拦下没发完货的订单');
    assert.throws(() => lifecycleForAdmin.archivedOrConflict(blocked), (e: { status?: number }) => e.status === 409);
    const restored = lifecycleForAdmin.changeLifecycle(base.store, 'customers', { action: 'restore', items: [{ id: customer.id, version: lifecycleForAdmin.businessRecords(base.store, 'customers', [customer.id], true)[0].version }] }, owner);
    assert.equal(restored.results[0].success, true);
    assert.throws(() => lifecycleForAdmin.changeLifecycle(base.store, 'customers', { action: 'archive', items: [] }, null));
  } finally {
    base.store.close();
  }
});
