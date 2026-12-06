// 助手的今日概览（modules/overview/server/workbench.ts 的 buildWorkbench）数生产任务：进行中的、计划在今天的只数不组装，
// 和“整类组装生产任务再按状态、完工进度、计划日筛”的数一样；没归档的才算（归档后完工被撤销、又没做完的不算），
// 取消的、做完的不算。内存库、虚构数据。
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { test } from 'node:test';
import { flowActions, flowForAdmin } from '../../flow/server/index.js';
import { buildWorkbench } from '../server/workbench.js';
import { workbenchFixture } from '../../../tests/support/flow-fixture.js';
import { actor } from '../../../tests/support/actor-fixture.js';
import { businessChanges } from '../../../tests/support/business-changes-fixture.js';
import { readsOf } from '../../../tests/support/sql-reads.js';

const date = '2026-10-29';

test('今日概览的进行中任务、今天计划的任务：只数不组装，和整类组装再筛的数一样', () => {
  const f = workbenchFixture(actor);
  try {
    const task = (quantity: string, plannedDate = date) =>
      f.flow.save('task', { productId: f.product.id, quantity, unit: '只', date, plannedDate, orderIds: [] }, actor);
    const complete = (taskId: number, goodQuantity: string) =>
      new flowActions.ProductionCompletion(f.store).execute({
        requestId: randomUUID(), taskIds: [taskId], date, operator: '虚构机台', allocation: 'shared-proportional',
        materials: [{ stockId: f.raw.id, unit: '张', issued: '1', returned: '0' }],
        quantities: [{ taskId, goodQuantity, scrapQuantity: '0' }],
      }, actor);
    const productionOf = (taskId: number) => f.flow.list('production').filter((p) => p.taskId === taskId).map((p) => p.id);
    // 今天计划的：没开工的、做了一半的；做完的；做完后归档、完工又被撤销的（没做完但已归档）；取消剩余的
    task('10');
    complete(task('10').id, '5');
    complete(task('10').id, '10');
    const archived = task('10');
    complete(archived.id, '10');
    const [done] = productionOf(archived.id);
    const result = flowForAdmin.archiveFlowDocuments(f.flow.store, { action: 'archive', items: [{ id: archived.id, version: f.flow.get(archived.id).version }] }, actor);
    assert.ok(result.results[0].success);
    businessChanges(f.store, actor).reverse(done);
    const cancelled = task('10');
    f.flow.cancel(cancelled.id, { version: cancelled.version, reason: '虚构取消', acknowledged: true }, actor);
    // 改前的数法：整类组装没归档的生产任务，已下达、进度不到 100 的是进行中，其中计划日（没有按单据日期）是今天的
    const before = (on: string) => {
      const active = f.flow.list('task').filter((t) => t.status === 'confirmed' && t.progress < 100);
      return { activeTasks: active.length, tasksToday: active.filter((t) => (t.plannedDate || t.date) === on).length };
    };
    for (const on of [date, '2026-11-01', '2026-10-30']) {
      const { seen, result: work } = readsOf(f.store, () => buildWorkbench(f.store, on));
      assert.deepEqual({ activeTasks: work.activeTasks, tasksToday: work.tasksToday }, before(on), on);
      assert.deepEqual(seen.filter((sql) => /^SELECT \* FROM flow_documents WHERE kind=\? ORDER BY/.test(sql)), [], '不整类组装生产任务');
    }
    // 夹具那张（计划 11-01）加今天没开工的、做了一半的；归档了的、做完的、取消的不算
    assert.deepEqual(before(date), { activeTasks: 3, tasksToday: 2 });
  } finally {
    f.store.close();
  }
});
