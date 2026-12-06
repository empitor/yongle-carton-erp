// 删除前一定留破坏前快照（docs/业务规则.md“写入”：删除和初始化前调用 snapshotBeforeDestructive）：删除引擎对外只有先拍快照的 delete；
// 不另拍快照的那条（modules/lifecycle/server/database-maintenance.ts 的 deleteAfterSnapshot，经插座 lifecycleForFlow）只给改订单连带删送货单用，
// 要本库真拍过快照的凭证（lifecycleForSales.takeSnapshot，构造函数私有）；客户产品订单和业务总览的入口都不转交这两样。
import '../../modules/import/server/index.js';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import * as business from '../../modules/overview/server/index.js';
import * as orders from '../../modules/sales/server/index.js';
import { lifecycleForFlow, lifecycleForSales } from '../../modules/lifecycle/server/index.js';
import { DatabaseMaintenanceService } from '../../modules/lifecycle/tests/lifecycle-support-fixture.js';
import { Store } from '../../modules/core/server/index.js';
import { fixture } from '../support/maintenance-fixture.js';

test('删除归档入口交出去的删除引擎只有 delete 一个删除方法（先拍快照），客户产品订单和业务总览的入口都不转交不另拍快照的删除和快照凭证', () => {
  // 加方法要先在这里登记：删东西的方法必须先拍快照
  assert.deepEqual(Object.getOwnPropertyNames(DatabaseMaintenanceService.prototype).sort(), [
    'constructor',
    'delete',
    'deletionAccess',
    'deletionActor',
    'preview',
    'replay',
  ]);
  assert.equal('deleteAfterSnapshot' in orders, false);
  assert.equal('TakenSnapshot' in orders, false);
  assert.equal('deleteAfterSnapshot' in business, false);
  assert.equal('TakenSnapshot' in business, false);
});

test('不另拍快照的删除只认删除归档拍的本库快照凭证：别的库的、自己造的凭证不删，拿本库的才删', () => {
  const f = fixture(),
    other = new Store(':memory:');
  try {
    const task = f.task(),
      engine = lifecycleForFlow.deletions(f.store),
      selection = { module: 'task', items: [{ id: task.id, version: task.version }] },
      request = () => ({ ...selection, requestId: randomUUID(), deletionDigest: engine.preview(selection, f.who).digest });
    assert.throws(
      () => engine.deleteAfterSnapshot(request(), f.who, 's', lifecycleForSales.takeSnapshot(other, 'fictional-other')),
      /不是这个业务库拍的/,
    );
    assert.throws(() => engine.deleteAfterSnapshot(request(), f.who, 's', { covers: () => true }), /不是这个业务库拍的/, '自己造的凭证不认');
    assert.equal(f.flow.get(task.id, 'task').id, task.id, '凭证不对，生产任务还在');
    engine.deleteAfterSnapshot(request(), f.who, 's', lifecycleForSales.takeSnapshot(f.store, 'fictional-same'));
    assert.throws(() => f.flow.get(task.id, 'task'), /不存在/);
  } finally {
    f.store.close();
    other.close();
  }
});
