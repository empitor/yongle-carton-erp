// 生产任务的完工进度缓存（flow_task_progress，modules/flow/server/documents/task-progress.ts）：每条写单据的路径都在同一事务里跟着改，
// 删除引擎删改单据后整表重算，出错回滚时缓存跟着回滚；体检能查出缓存和单据对不上；“待处理”按缓存圈、和按单据现算的一样。
// 每一步都拿整张缓存表和 currentTaskProgress 现算的比，另写死几处期望的数，免得两边一起错。内存库、虚构数据。
import { mock, test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { inSavepoint, many, resetClear, resetCounts, resetParticipants, type Store } from '../../core/server/index.js';
import { quantityUnits } from '../../core/shared/index.js';
import { documentCorrections } from '../server/index.js';
import { insertFlowDocument, writeFlowDocument } from '../server/documents/document-store.js';
import { openIds } from '../server/documents/list-ids.js';
import { rewriteRefs } from '../server/documents/refs.js';
import { storedDocument } from '../server/documents/read.js';
import { currentTaskProgress, taskProgressMismatches } from '../server/documents/task-progress.js';
import { inventoryConsistency } from '../server/rules/inventory-check.js';
import { fixture } from '../../../tests/support/maintenance-fixture.js';
import { command } from '../../../tests/support/data-management-fixture.js';
import { saveDoc } from '../../../tests/support/receive-fixture.js';
import { rows } from '../../../tests/support/table-rows.js';

type F = ReturnType<typeof fixture>;
const DATE = '2026-10-27';

/** 整张缓存表：任务编号 → [计划数, 已入库合格数]（千分整数） */
const cached = (store: Store) =>
  Object.fromEntries(
    many(store.db, rows.flow_task_progress, 'SELECT task_id,planned_units,completed_units FROM flow_task_progress ORDER BY task_id').map((r) => [
      r.task_id,
      [r.planned_units, r.completed_units],
    ]),
  );
/** 按单据现算的，和 cached 同一个样子 */
const computed = (store: Store) =>
  Object.fromEntries([...currentTaskProgress(store)].sort(([a], [b]) => a - b).map(([id, p]) => [id, [p.planned, p.completed]]));
/** 缓存和现算一样，返回缓存（再拿去比写死的数） */
function synced(f: F, step: string) {
  const table = cached(f.store);
  assert.deepEqual(table, computed(f.store), step + '：缓存和按单据现算的不一样');
  assert.deepEqual(taskProgressMismatches(f.store), [], step);
  return table;
}

/** 准备：到货 1000 张纸板（完工领料用），返回几种写法 */
function world() {
  const f = fixture();
  f.arrival();
  const taskInput = (quantity: string) => ({ date: DATE, productId: f.product.id, quantity, unit: '只', orderIds: [], plannedDate: DATE });
  const task = (quantity: string) => f.flow.save('task', taskInput(quantity), f.who);
  const editTask = (id: number, quantity: string) => f.flow.save('task', { ...taskInput(quantity), version: f.flow.get(id).version }, f.who, id);
  const pending = (taskId: number | null, good: string) =>
    saveDoc(f.flow, 'production', {
      date: DATE, taskId, productId: f.product.id, finishedStockId: f.finished.id, goodQuantity: good, operator: '虚构员工',
      materials: [{ stockId: f.raw.id, issued: '1', returned: '0' }],
    }, f.who);
  const check = (id: number) => f.base.check({ id });
  const done = (taskId: number | null, good: string) => {
    const d = pending(taskId, good);
    check(d.id);
    return d;
  };
  const undo = (id: number, reason: string) => ({ version: f.flow.get(id).version, reason, acknowledged: true });
  const reverse = (id: number) => f.flow.reverse(id, undo(id, '虚构登记错了'), f.who);
  const cancel = (id: number) => f.flow.cancel(id, undo(id, '虚构不做了'), f.who);
  /** 更正完工单：改合格数，taskId 给了换挂的任务（本机管理员） */
  const correct = (id: number, good: string, taskId?: number | null) => {
    const input = { expectedVersion: f.flow.get(id).version, reason: '虚构：登记错了', goodQuantity: good, ...(taskId === undefined ? {} : { taskId }) };
    const plan = documentCorrections.planCorrection(f.store, id, input, f.who);
    const done = documentCorrections.correctDocument(f.store, id, { ...input, previewDigest: plan.previewDigest, requestId: randomUUID() }, f.who);
    return { id: done.replacementId };
  };
  const remove = (id: number) => f.del(f.flow.get(id).kind, f.flow.get(id));
  return { f, task, editTask, pending, check, done, reverse, cancel, correct, remove };
}

test('安排、改数量、取消生产任务：缓存跟着记计划数，取消的任务行还在（待处理按状态再筛）', () => {
  const w = world();
  try {
    const a = w.task('100'),
      b = w.task('2.5');
    assert.deepEqual(synced(w.f, '安排'), { [a.id]: [100000, 0], [b.id]: [2500, 0] });
    w.editTask(a.id, '80');
    assert.deepEqual(synced(w.f, '改数量')[a.id], [80000, 0]);
    w.cancel(b.id);
    assert.deepEqual(synced(w.f, '取消')[b.id], [2500, 0]);
    assert.ok(!openIds(w.f.store, 'task').includes(b.id), '取消的任务不在待处理里');
  } finally {
    w.f.store.close();
  }
});

test('登记完工：待核对的不算，核对入库后算；直接取消待核对的不动', () => {
  const w = world();
  try {
    const t = w.task('100');
    const waiting = w.pending(t.id, '30');
    assert.deepEqual(synced(w.f, '登记待核对')[t.id], [100000, 0]);
    w.check(waiting.id);
    assert.deepEqual(synced(w.f, '核对入库')[t.id], [100000, 30000]);
    w.cancel(w.pending(t.id, '5').id);
    assert.deepEqual(synced(w.f, '取消待核对')[t.id], [100000, 30000]);
    w.done(t.id, '70');
    assert.deepEqual(synced(w.f, '做完')[t.id], [100000, 100000]);
    assert.ok(!openIds(w.f.store, 'task').includes(t.id), '做完的任务不在待处理里');
  } finally {
    w.f.store.close();
  }
});

test('撤销已入库的完工单：已入库合格数扣回', () => {
  const w = world();
  try {
    const t = w.task('100');
    const d = w.done(t.id, '40');
    w.done(t.id, '10');
    w.reverse(d.id);
    assert.deepEqual(synced(w.f, '撤销')[t.id], [100000, 10000]);
  } finally {
    w.f.store.close();
  }
});

test('更正完工单：改合格数、本机管理员换挂别的任务，原任务和新任务都对', () => {
  const w = world();
  try {
    const a = w.task('100'),
      b = w.task('50');
    const d = w.done(a.id, '40');
    const fixed = w.correct(d.id, '35');
    assert.deepEqual(synced(w.f, '改合格数')[a.id], [100000, 35000]);
    w.correct(fixed.id, '20', b.id);
    const table = synced(w.f, '换任务');
    assert.deepEqual([table[a.id], table[b.id]], [[100000, 0], [50000, 20000]]);
  } finally {
    w.f.store.close();
  }
});

test('删除引擎删完工单、删生产任务：删完整表重算，删掉的任务没有行', () => {
  const w = world();
  try {
    const a = w.task('100'),
      b = w.task('50');
    const d = w.done(a.id, '40');
    w.done(b.id, '10');
    w.remove(d.id);
    assert.deepEqual(synced(w.f, '删完工单')[a.id], [100000, 0]);
    w.remove(b.id);
    assert.deepEqual(synced(w.f, '删任务'), { [a.id]: [100000, 0] });
  } finally {
    w.f.store.close();
  }
});

// 整个初始化（各模块一起清、清完没有剩下的表）在 tests/admin/business-reset.test.ts；这里只看单据流转登记的那一段把缓存清空
test('数据管理改生产任务的数量、初始化业务数据：缓存跟着改、跟着清空', () => {
  const w = world();
  try {
    const t = w.task('100');
    w.done(t.id, '30');
    w.f.dataManagement.execute(command('task', 'update', [w.f.flow.get(t.id)], { quantity: '60' }), w.f.who, 's');
    assert.deepEqual(synced(w.f, '数据管理')[t.id], [60000, 30000]);
    const rule = resetParticipants(['单据流转']).find((r) => 'flow_task_progress' in r.tables);
    assert.ok(rule, '单据流转登记了初始化时清缓存');
    assert.equal(resetCounts(w.f.store, rule).flow_task_progress, 1);
    resetClear(w.f.store, rule);
    assert.deepEqual(cached(w.f.store), {});
  } finally {
    w.f.store.close();
  }
});

test('乱序走一串操作：每一步之后整张缓存表都等于按单据现算的', () => {
  const w = world();
  try {
    const a = w.task('100');
    synced(w.f, '新建任务甲');
    const first = w.pending(a.id, '30');
    synced(w.f, '甲登记完工（待核对）');
    const b = w.task('50');
    synced(w.f, '新建任务乙');
    const other = w.done(b.id, '20');
    synced(w.f, '乙登记并核对');
    w.check(first.id);
    synced(w.f, '核对甲的完工');
    w.editTask(b.id, '40');
    synced(w.f, '改乙的数量');
    w.reverse(other.id);
    synced(w.f, '撤销乙的完工');
    const moved = w.correct(first.id, '25', b.id);
    assert.deepEqual(synced(w.f, '更正甲的完工换到乙'), { [a.id]: [100000, 0], [b.id]: [40000, 25000] });
    const loose = w.done(null, '5');
    synced(w.f, '不挂任务的完工');
    w.correct(loose.id, '6', a.id);
    synced(w.f, '更正不挂任务的完工挂到甲');
    w.remove(moved.id);
    synced(w.f, '删完工单');
    w.remove(a.id);
    assert.deepEqual(synced(w.f, '删任务甲'), { [b.id]: [40000, 0] });
    w.remove(b.id);
    assert.deepEqual(synced(w.f, '删任务乙'), {});
  } finally {
    w.f.store.close();
  }
});

// 照常办的路径写完单据都会先重写关联、再补写一次，最后的结果看不出顺序问题；这里直接写单据，关联还没跟上时就核对
test('写单据时正在写的那张按内容算：新插入的已入库完工单关联还没写、原地换挂任务关联还是旧的，缓存都已经对了', () => {
  const w = world();
  try {
    const a = w.task('100'),
      b = w.task('50');
    const template = storedDocument(w.f.store, w.done(null, '1').id, 'production');
    const id = insertFlowDocument(w.f.store, {
      date: DATE, status: 'confirmed', document: { ...template, taskId: a.id, goodQuantity: '30' }, actor: w.f.who, at: '2026-10-27T08:00:00.000Z',
    });
    assert.deepEqual(synced(w.f, '插入后、写关联前')[a.id], [100000, 30000]);
    rewriteRefs(w.f.store, id, storedDocument(w.f.store, id));
    writeFlowDocument(w.f.store, id, { ...storedDocument(w.f.store, id, 'production'), taskId: b.id });
    const moved = synced(w.f, '换挂任务后、重写关联前');
    assert.deepEqual([moved[a.id], moved[b.id]], [[100000, 0], [50000, 30000]]);
    rewriteRefs(w.f.store, id, storedDocument(w.f.store, id));
    synced(w.f, '重写关联后');
  } finally {
    w.f.store.close();
  }
});

test('写完单据后出错回滚：缓存跟着回滚；删除后整表重算出错，整单删除回滚', () => {
  const w = world();
  try {
    const t = w.task('100'),
      waiting = w.pending(t.id, '30');
    const before = synced(w.f, '准备');
    // 核对已经写完单据、缓存，记修改历史时出错
    w.f.store.db.exec("CREATE TRIGGER fictional_audit_failure BEFORE INSERT ON business_audit WHEN NEW.action='confirm' BEGIN SELECT RAISE(ABORT,'虚构记历史失败'); END");
    const prepared = mock.method(w.f.store.db, 'prepare');
    assert.throws(() => w.check(waiting.id), /虚构记历史失败/);
    assert.ok(prepared.mock.calls.some((c) => String(c.arguments[0]).includes('INTO flow_task_progress')), '出错前缓存确实写过');
    prepared.mock.restore();
    w.f.store.db.exec('DROP TRIGGER fictional_audit_failure');
    assert.equal(w.f.flow.get(waiting.id).status, 'draft');
    assert.deepEqual(synced(w.f, '核对回滚'), before);
    // 同一保存点里直接写单据再出错
    assert.throws(() =>
      inSavepoint(w.f.store.db, () => {
        writeFlowDocument(w.f.store, t.id, { ...storedDocument(w.f.store, t.id, 'task'), quantity: '10' });
        assert.deepEqual(cached(w.f.store)[t.id], [10000, 0], '写的时候缓存跟着改了');
        throw new Error('虚构写完出错');
      }),
    /虚构写完出错/);
    assert.deepEqual(synced(w.f, '保存点回滚'), before);
    // 删除引擎：删完工单后整表重算时出错，单据和缓存都回到删之前
    const d = w.done(t.id, '40');
    const full = synced(w.f, '删之前');
    w.f.store.db.exec("CREATE TRIGGER fictional_rebuild_failure BEFORE INSERT ON flow_task_progress BEGIN SELECT RAISE(ABORT,'虚构重算失败'); END");
    assert.throws(() => w.remove(d.id), /虚构重算失败/);
    w.f.store.db.exec('DROP TRIGGER fictional_rebuild_failure');
    assert.equal(w.f.flow.get(d.id).status, 'confirmed');
    assert.deepEqual(synced(w.f, '删除回滚'), full);
  } finally {
    w.f.store.close();
  }
});

test('体检：缓存记错、少行、多行都报出单号和两边的数；任务数量读不出来记没做完', () => {
  const w = world();
  try {
    const a = w.task('100'),
      b = w.task('50');
    w.done(a.id, '30');
    assert.deepEqual(inventoryConsistency(w.f.store).taskProgressMismatches, []);
    w.f.store.db.prepare('UPDATE flow_task_progress SET completed_units=0 WHERE task_id=?').run(a.id);
    w.f.store.db.prepare('DELETE FROM flow_task_progress WHERE task_id=?').run(b.id);
    w.f.store.db.prepare('INSERT INTO flow_task_progress(task_id,planned_units,completed_units) VALUES(?,1000,0)').run(b.id + 1000);
    const numberOf = (id: number) => w.f.flow.get(id).number;
    assert.deepEqual(inventoryConsistency(w.f.store).taskProgressMismatches, [
      '生产任务 ' + numberOf(a.id) + '的完工进度记计划 100 只、已入库 0 只，按单据算计划 100 只、已入库 30 只',
      '生产任务 ' + numberOf(b.id) + '的完工进度记没有，按单据算计划 50 只、已入库 0 只',
      '一张已经不在的生产任务的完工进度记计划 1 只、已入库 0 只，按单据算没有',
    ]);
    w.f.store.db.prepare("UPDATE flow_documents SET document=json_set(document,'$.quantity','虚构坏数') WHERE id=?").run(b.id);
    const broken = inventoryConsistency(w.f.store);
    assert.deepEqual(broken.taskProgressMismatches, []);
    assert.ok(broken.unfinished.some((u) => u.includes('生产任务的完工进度没有核对')), broken.unfinished.join('；'));
  } finally {
    w.f.store.close();
  }
});

test('待处理的生产任务按缓存圈：不读完工单，和按任务视图的完工进度算的一样', () => {
  const w = world();
  try {
    const tasks = ['100', '50', '20', '10', '3'].map((q) => w.task(q));
    w.done(tasks[0].id, '40');
    w.done(tasks[1].id, '50');
    w.done(tasks[2].id, '25');
    w.reverse(w.done(tasks[3].id, '10').id);
    w.cancel(tasks[4].id);
    w.pending(tasks[0].id, '60');
    const prepared = mock.method(w.f.store.db, 'prepare');
    const open = openIds(w.f.store, 'task');
    assert.ok(!prepared.mock.calls.some((c) => /production|goodQuantity/.test(String(c.arguments[0]))), '没读完工单');
    prepared.mock.restore();
    const byView = w.f.flow
      .list('task', true)
      .filter((t) => t.status === 'confirmed' && quantityUnits(t.completed) < quantityUnits(t.quantity))
      .map((t) => t.id);
    assert.deepEqual([...open].sort((x, y) => x - y), byView.sort((x, y) => x - y));
    assert.deepEqual([...open].sort((x, y) => x - y), [tasks[0].id, tasks[3].id]);
  } finally {
    w.f.store.close();
  }
});
