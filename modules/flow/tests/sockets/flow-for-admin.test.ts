// 插座 flowForAdmin：单据流转交给数据管理服务端的（数据管理里给助手的 records.* 查记录、改记录用）：
// 单据的读法和保存、到货记录，按状态筛单据的两个比法。重写单据流转时靠这些测试判断插座有没有接对。全部是虚构数据，只用内存库。
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { flowForAdmin } from '../../server/index.js';
import { clerk, flowFixture } from '../../../../tests/support/flow-fixture.js';
import { markArchived } from '../../../core/tests/core-support-fixture.js';

test('documents：按种类读单据（只读这几张、含归档的说明），存一张（生产任务保存即下达）', () => {
  const f = flowFixture();
  try {
    const docs = flowForAdmin.documents(f.store);
    const task = docs.save('task', { date: '2026-10-27', productId: f.product.id, quantity: '10', unit: '只', orderIds: [] }, clerk);
    assert.equal(task.kind, 'task');
    assert.equal(task.status, 'confirmed', '保存即下达');
    const other = docs.save('task', { date: '2026-10-28', productId: f.product.id, quantity: '5', unit: '只', orderIds: [] }, clerk);
    assert.deepEqual(docs.list('task', false, undefined, [task.id]).map((d) => d.id), [task.id]);
    assert.deepEqual(docs.list(undefined, false).map((d) => d.id).sort(), [task.id, other.id].sort());
    markArchived(f.store, 'flow_task', other.id, clerk);
    assert.deepEqual(docs.list('task').map((d) => d.id), [task.id], '归档的默认不读');
    assert.deepEqual(docs.list('task', true, undefined, [other.id]).map((d) => d.id), [other.id]);
  } finally {
    f.store.close();
  }
});

test('documents.arrivalRecords：到货记录按到货单编号只组装这几张', () => {
  const f = flowFixture();
  try {
    const first = f.arrive('虚构甲', '30');
    f.arrive('虚构乙', '20');
    const docs = flowForAdmin.documents(f.store);
    assert.equal(docs.arrivalRecords().length, 2);
    const only = docs.arrivalRecords({}, { flowIds: [first.id] });
    assert.deepEqual(only.map((r) => r.flowId), [first.id]);
    assert.equal(only[0].lines.length, 1);
  } finally {
    f.store.close();
  }
});

test('documentInfoFields：已生效单据只改说明时能改的栏目', () => {
  const { documentInfoFields } = flowForAdmin;
  assert.deepEqual([...documentInfoFields.arrival].sort(), ['actualTime', 'notes']);
  assert.deepEqual([...documentInfoFields.delivery].sort(), ['actualTime', 'address', 'contact', 'notes', 'phone']);
  assert.deepEqual([...documentInfoFields.production].sort(), ['notes', 'operator']);
});

test('按界面叫法筛状态：对上的算、对不上的不算，没给状态都算', () => {
  const { matchesFlowStatus } = flowForAdmin;
  assert.equal(matchesFlowStatus({ status: 'confirmed' }, 'arrival', '已入库'), true);
  assert.equal(matchesFlowStatus({ status: 'confirmed' }, 'arrival', '已撤销'), false);
  assert.equal(matchesFlowStatus({ status: 'reversed' }, 'production', ''), true);
});

test('人说的旧叫法按存的状态认，不是旧叫法的是 undefined', () => {
  const { matchesFlowSaying } = flowForAdmin;
  assert.equal(matchesFlowSaying({ status: 'confirmed' }, 'arrival', '已确认收货'), true);
  assert.equal(matchesFlowSaying({ status: 'confirmed' }, 'production', '已确认收货'), false);
  assert.equal(matchesFlowSaying({ status: 'confirmed' }, 'arrival', '已入库'), undefined);
});
