// 单据列表 GET /flow 的 task=、number= 不带 kind 时按全部种类找（和按日期圈、取页不给种类时一样），不悄悄只找生产任务或完工
// （审查 ②a 必须改 1，modules/flow/server/router.ts 的 candidateIds）。内存库、虚构数据。
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { z } from 'zod';
import { flowViewSchema } from '../shared/index.js';
import { flowFixture, clerk } from '../../../tests/support/flow-fixture.js';
import { startHttp } from '../../../tests/support/http-fixture.js';
import { flowChanges } from './flow-changes-fixture.js';

const f = flowFixture();
let h: Awaited<ReturnType<typeof startHttp>>;
let task = 0,
  completion = 0;

before(async () => {
  const changes = flowChanges(f.store, clerk);
  task = changes.confirmed(
    'task',
    '2026-10-01',
    { plannedDate: '2026-10-05', productId: f.product.id, productName: f.product.name, quantity: '100', notes: '' },
    { number: 'ZZ-虚构-任务' },
  );
  completion = changes.confirmed(
    'production',
    '2026-10-02',
    { taskId: task, productId: f.product.id, goodQuantity: '40', operator: '虚构机台', materials: [{ stockId: f.raw.id, issued: '1' }] },
    { number: 'ZZ-虚构-完工' },
  );
  // 完工找任务走 flow_refs.task_id
  f.store.db.prepare('INSERT INTO flow_refs(document_id,task_id) VALUES(?,?)').run(completion, task);
  h = await startHttp(f.store);
});
after(async () => {
  await h.close();
  f.store.close();
});

const docs = z.array(flowViewSchema());
const readIds = async (path: string) => {
  const r = await h.get(path);
  assert.equal(r.status, 200, path);
  return docs.parse(await r.json()).map((d) => d.id).sort((a, b) => a - b);
};

test('number=<文字> 不带 kind：各种单据的单号都找，带 kind 只找这一种', async () => {
  const text = encodeURIComponent('ZZ-虚构');
  assert.deepEqual(await readIds('/flow?number=' + text), [task, completion].sort((a, b) => a - b));
  assert.deepEqual(await readIds('/flow?kind=task&number=' + text), [task]);
  assert.deepEqual(await readIds('/flow?kind=production&number=' + text), [completion]);
});

test('task=<任务> 不带 kind：挂在这张任务上的各种单据都回，带 kind 只回这一种', async () => {
  assert.deepEqual(await readIds('/flow?task=' + task), [completion]);
  assert.deepEqual(await readIds('/flow?kind=production&task=' + task), [completion]);
  assert.deepEqual(await readIds('/flow?kind=task&task=' + task), []);
});
