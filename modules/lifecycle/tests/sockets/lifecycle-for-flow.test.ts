// 插座 lifecycleForFlow：删除归档交给单据流转服务端的删除引擎（本机管理员改订单时连带整张删掉送货单）：
// 预览给范围摘要；不另拍快照的删除只认删除归档拍的、本库的快照凭证，同一请求编号只删一次。
// 重写删除归档时靠这些测试判断插座有没有接对。全部是虚构数据，只用内存库。
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { test } from 'node:test';
import { Store } from '../../../core/server/index.js';
import { lifecycleForFlow, lifecycleForSales } from '../../server/index.js';
import { fixture } from '../../../../tests/support/maintenance-fixture.js';

test('deletions：预览给范围摘要；别的库、自己造的快照凭证不删，本库拍的才删，同一请求重试原样返回', () => {
  const f = fixture(),
    other = new Store(':memory:');
  try {
    const task = f.task(),
      engine = lifecycleForFlow.deletions(f.store),
      selection = { module: 'task', items: [{ id: task.id, version: task.version }] };
    const digest = engine.preview(selection, f.who).digest;
    assert.equal(typeof digest, 'string');
    const request = { ...selection, requestId: randomUUID(), deletionDigest: digest };
    assert.throws(() => engine.deleteAfterSnapshot(request, f.who, 's', lifecycleForSales.takeSnapshot(other, 'fictional-other')), /不是这个业务库拍的/);
    assert.throws(() => engine.deleteAfterSnapshot(request, f.who, 's', { covers: () => true }), /不是这个业务库拍的/);
    assert.equal(f.flow.get(task.id, 'task').id, task.id, '凭证不对，生产任务还在');
    const snapshot = lifecycleForSales.takeSnapshot(f.store, 'fictional-same');
    const first = engine.deleteAfterSnapshot(request, f.who, 's', snapshot);
    assert.throws(() => f.flow.get(task.id, 'task'), /不存在/);
    assert.deepEqual(engine.deleteAfterSnapshot(request, f.who, 's', snapshot), first, '同一请求编号只删一次，重试原样返回');
  } finally {
    f.store.close();
    other.close();
  }
});
