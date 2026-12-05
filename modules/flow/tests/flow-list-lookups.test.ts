// 单据列表 GET /flow 给下拉和详情的两种读法（modules/flow/server/router.ts）：task=<任务> 只读挂在这张任务上的完工，
// number=<文字> 按单号找最近的 20 张（已做完的也在）。都不整类读。内存库、虚构数据。
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { z } from 'zod';
import { flowViewSchema } from '../shared/index.js';
import { flowFixture, clerk } from '../../../tests/support/flow-fixture.js';
import { startHttp } from '../../../tests/support/http-fixture.js';
import { readsOfAsync } from '../../../tests/support/sql-reads.js';
import { flowChanges } from './flow-changes-fixture.js';

const f = flowFixture();
let h: Awaited<ReturnType<typeof startHttp>>;
const tasks: number[] = [];
const completions = new Map<number, number[]>();

/** 一张已下达的生产任务，单号 SC-虚构-<三位序号> */
const task = (i: number) =>
  flowChanges(f.store, clerk).confirmed(
    'task',
    '2026-10-01',
    { plannedDate: '2026-10-05', productId: f.product.id, productName: f.product.name, quantity: '100', notes: '' },
    { number: 'SC-虚构-' + String(i).padStart(3, '0') },
  );
/** 给任务登记一张已入库的完工，连同关联行（完工找任务走 flow_refs.task_id） */
function completion(taskId: number, good: string) {
  const id = flowChanges(f.store, clerk).confirmed('production', '2026-10-02', {
    taskId, productId: f.product.id, goodQuantity: good, operator: '虚构机台', materials: [{ stockId: f.raw.id, issued: '1' }],
  });
  f.store.db.prepare('INSERT INTO flow_refs(document_id,task_id) VALUES(?,?)').run(id, taskId);
  completions.set(taskId, [...(completions.get(taskId) ?? []), id]);
}

before(async () => {
  // 30 张任务：前 25 张做完了（第 0 张分两次完工），后 5 张没做完
  for (let i = 0; i < 30; i++) {
    const id = task(i);
    tasks.push(id);
    if (i === 0) {
      completion(id, '40');
      completion(id, '60');
    } else if (i < 25) completion(id, '100');
  }
  h = await startHttp(f.store);
});
after(async () => {
  await h.close();
  f.store.close();
});

const docs = z.array(flowViewSchema());
const readDocs = async (path: string) => {
  const r = await h.get(path);
  assert.equal(r.status, 200, path);
  return docs.parse(await r.json());
};
const ids = (rows: readonly { id: number }[]) => rows.map((r) => r.id).sort((a, b) => a - b);
const wholeKind = (seen: string[]) => seen.filter((sql) => /^SELECT \* FROM flow_documents WHERE kind=\? ORDER BY/.test(sql));

test('task=<任务>：只回挂在这张任务上的完工，不整类读完工', async () => {
  let found: z.output<typeof docs> = [];
  const { seen } = await readsOfAsync(f.store, async () => {
    found = await readDocs('/flow?kind=production&task=' + tasks[0]);
  });
  assert.deepEqual(ids(found), completions.get(tasks[0]));
  assert.ok(found.every((d) => d.kind === 'production' && d.taskId === tasks[0]));
  assert.deepEqual(wholeKind(seen), [], '不整类读');
  assert.deepEqual(await readDocs('/flow?kind=production&task=' + tasks[29]), [], '没完工的任务没有');
});

test('number=<文字>：按单号找，已做完的也在，最多回最近的 20 张，不整类读', async () => {
  const one = await readDocs('/flow?kind=task&number=' + encodeURIComponent('SC-虚构-003'));
  assert.deepEqual(ids(one), [tasks[3]]);
  assert.ok(one[0].kind === 'task' && one[0].progress === 100, '已做完的也找得到');
  let many: z.output<typeof docs> = [];
  const { seen } = await readsOfAsync(f.store, async () => {
    many = await readDocs('/flow?kind=task&number=' + encodeURIComponent('sc-虚构'));
  });
  assert.deepEqual(ids(many), tasks.slice(-20), '不分大小写，最近的 20 张');
  assert.deepEqual(wholeKind(seen), [], '不整类读');
  assert.deepEqual(await readDocs('/flow?kind=task&number=' + encodeURIComponent('没有这个单号')), []);
});
