// 待入库完工合计（modules/flow/server/documents/read.ts 的 waitingGood）去掉归档的那几张时按编号查归档（Store.archivedAmong），
// 不把全部归档完工单编号读进来：归档多了以后，读生产任务、核对入库、保存任务都调它，整份读会随归档量变慢。内存库、虚构数据。
import { mock, test } from 'node:test';
import assert from 'node:assert/strict';
import { flowEntity } from '../shared/index.js';
import { businessFixture } from '../../../tests/support/flow-fixture.js';
import { saveDoc } from '../../../tests/support/receive-fixture.js';
import { readsOf } from '../../../tests/support/sql-reads.js';

test('待入库完工合计不读全部归档完工单编号，只按读到的几张查归档；归档的那张照旧不算', () => {
  const f = businessFixture();
  try {
    const raw = f.arrival('1000').lines[0]?.stockId;
    if (raw == null) throw new Error('虚构到货没有入库存品');
    const task = f.task('100');
    const pending = (good: string) =>
      saveDoc(f.flow, 'production', {
        date: '2026-10-27', taskId: task.id, productId: f.product.id, goodQuantity: good, operator: '虚构员工',
        materials: [{ stockId: raw, issued: '1', returned: '0' }],
      }, f.actor);
    pending('5');
    const archived = pending('7');
    // 已入库、已归档的完工单一大批：整份读归档编号时会全读进来
    for (let i = 0; i < 30; i++) {
      const done = f.confirm('production', {
        taskId: null, productId: f.product.id, goodQuantity: '1', operator: '虚构员工', materials: [{ stockId: raw, issued: '1', returned: '0' }],
      });
      f.store.markArchived(flowEntity('production'), done.id, f.actor.id);
    }
    f.store.markArchived(flowEntity('production'), archived.id, f.actor.id);

    const archivedIds = mock.method(f.store, 'archivedIds');
    const { result, rows } = readsOf(f.store, () => [f.flow.waitingGood(), f.flow.waitingGood([task.id]), f.flow.get(task.id, 'task').pendingCompleted]);
    assert.deepEqual(result, [new Map([[task.id, 5000]]), new Map([[task.id, 5000]]), '5']);
    assert.equal(archivedIds.mock.callCount(), 0);
    // 读进来的只有这几张待入库的、它们的归档标记和任务本身那几行，不随归档量涨
    assert.ok(rows < 30, '读了 ' + rows + ' 行');
  } finally {
    f.store.close();
  }
});
