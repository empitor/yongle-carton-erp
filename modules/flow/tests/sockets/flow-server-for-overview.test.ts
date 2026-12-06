// 插座 flowServerForOverview：业务总览的记录详情、关联业务、工作台读单据和仓库日报。重写单据流转时靠这些测试判断插座有没有接对。
// 只经出口拿插座值；全部是虚构数据、内存库。
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { flowServerForOverview } from '../../server/index.js';
import { flowFixture } from '../../../../tests/support/flow-fixture.js';

function world() {
  const f = flowFixture();
  const arrived = f.arrive('虚构送货单-日报', '5');
  const pending = f.draft('arrival', {
    supplierId: f.supplier.id,
    reference: '虚构送货单-待核对',
    lines: [{ stockId: f.raw.id, item: { name: f.raw.name, unit: '张' }, quantity: '3' }],
  });
  const task = f.task({ productId: f.product.id, quantity: '10', unit: '只', plannedDate: '2026-10-27', orderIds: [] });
  return { f, arrived, pending, task };
}

test('读单据：按编号、按种类和编号、草稿编号、生产任务条数', () => {
  const { f, arrived, pending, task } = world();
  const docs = flowServerForOverview.documents(f.store);
  assert.deepEqual([docs.get(task.id).kind, docs.get(arrived.id).status], ['task', 'confirmed']);
  assert.deepEqual(docs.list('arrival', true, undefined, [arrived.id, pending.id]).map((d) => d.id).sort(), [arrived.id, pending.id].sort());
  assert.deepEqual(docs.draftIds('arrival'), [pending.id]);
  assert.deepEqual(docs.openTaskCounts('2026-10-27'), { active: 1, planned: 1 });
  assert.deepEqual(docs.openTaskCounts('2026-10-28'), { active: 1, planned: 0 });
});

test('仓库日报：到货、送货记录，待处理张数，这天的生产任务', () => {
  const { f, arrived, task } = world();
  const daily = flowServerForOverview.daily(f.store);
  assert.deepEqual(daily.records('arrival', undefined, { flowIds: [arrived.id] }).map((r) => r.number), [arrived.number]);
  assert.deepEqual(daily.records('delivery', undefined, { includeArchived: true }), []);
  assert.equal(daily.pendingCount('arrival'), 1);
  assert.equal(daily.pendingCount('delivery'), 0);
  assert.deepEqual(daily.tasksFor('2026-10-27', []).map((t) => t.id), [task.id]);
});
