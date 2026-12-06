// 单据列表 GET /flow：withMetrics=1 在服务端筛、排、分页并带页头统计；scope=open 只组装没办完的；
// 按日期筛的先按计划日、单据日期圈编号。不带 page 照旧回全部（下拉、助手用）。
// 结果和改前前端的筛法（下面 beforeFilter 照抄 modules/flow/web/useFlowList.ts 改前的 flowFilter）逐条相同。
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { z } from 'zod';
import { operationsSharedForFlow } from '../../operations/shared/index.js';
import { flowStatusText, flowViewSchema, type FlowDocView } from '../shared/index.js';
import { flowFixture, clerk } from '../../../tests/support/flow-fixture.js';
import { archiveDoc, orderedPurchase } from '../../../tests/support/receive-fixture.js';
import { startHttp } from '../../../tests/support/http-fixture.js';
import { readsOfAsync } from '../../../tests/support/sql-reads.js';
import { flowChanges } from './flow-changes-fixture.js';

const f = flowFixture();
let h: Awaited<ReturnType<typeof startHttp>>;
const openIds: number[] = [];
const archivedArrivals: number[] = [];

/** 一张已下达的生产任务：quantity 只；notes 给搜索用 */
function task(i: number, plannedDate: string, notes = '') {
  return flowChanges(f.store, clerk).confirmed('task', '2026-10-01', {
    plannedDate, productId: f.product.id, productName: f.product.name, quantity: '100', notes,
  }, { number: 'SC-虚构-' + String(i).padStart(3, '0') });
}
/** 给任务登记一张已入库的完工（合格数 good），连同关联行（完工找任务走 flow_refs.task_id） */
function completion(taskId: number, good: string) {
  const id = flowChanges(f.store, clerk).confirmed('production', '2026-10-02', {
    taskId, productId: f.product.id, goodQuantity: good, operator: '虚构机台', materials: [{ stockId: f.raw.id, issued: '1' }],
  });
  f.store.db.prepare('INSERT INTO flow_refs(document_id,task_id) VALUES(?,?)').run(id, taskId);
}

before(async () => {
  // 120 张任务：100 张做完了（计划日 2026-10 上旬），20 张没做完（10 张计划在 2020 年、逾期，10 张在 2099 年；其中 5 张做了一半）
  for (let i = 0; i < 100; i++) completion(task(i, '2026-10-' + String((i % 9) + 1).padStart(2, '0'), i < 3 ? '虚构加急' : ''), '100');
  for (let i = 100; i < 120; i++) {
    const id = task(i, i < 110 ? '2020-01-' + String(i - 99).padStart(2, '0') : '2099-02-' + String(i - 109).padStart(2, '0'), i === 115 ? '虚构加急' : '');
    if (i % 4 === 0) completion(id, '50');
    openIds.push(id);
  }
  // 三张已归档的到货单（到货页“已归档”档）
  for (const reference of ['GYS-虚构-A', 'GYS-虚构-B', 'GYS-虚构-C']) {
    const doc = f.arrive(reference, '10');
    archivedArrivals.push(archiveDoc(f.flow, doc.id, false, clerk, doc.version).id);
  }
  h = await startHttp(f.store);
});
after(async () => {
  await h.close();
  f.store.close();
});

const docs = z.array(flowViewSchema());
const pageSchema = z.object({
  rows: docs,
  filteredRecords: z.number(),
  totalRecords: z.number(),
  page: z.number().optional(),
  metrics: z.object({ open: z.number(), overdue: z.number(), completable: z.number(), waiting: z.number() }),
});
const answer = async (path: string): Promise<unknown> => {
  const r = await h.get(path);
  assert.equal(r.status, 200, path);
  return r.json();
};
/** 不带 withMetrics 的单据数组、带了的一页 */
const readDocs = async (path: string) => docs.parse(await answer(path));
const readPage = async (path: string) => pageSchema.parse(await answer(path));
const ids = (rows: readonly { id: number }[]) => rows.map((r) => r.id);

/** 改前前端的筛法（useFlowList.ts 的 flowFilter 和排序），只用来对照 */
function beforeFilter(rows: FlowDocView[], o: { scope: 'open' | 'all'; q?: string; state?: string; from?: string; to?: string }) {
  const open = (r: FlowDocView) =>
    !r.archived && (r.status === 'draft' || (r.kind === 'task' && r.status === 'confirmed' && Number('progress' in r ? r.progress : 0) < 100));
  const q = (o.q ?? '').toLowerCase();
  return rows
    .filter(
      (r) =>
        (o.scope === 'all' || open(r)) &&
        (!q || JSON.stringify(r).toLowerCase().includes(q)) &&
        (!o.state || flowStatusText(r) === o.state) &&
        (!o.from || operationsSharedForFlow.planDate(r) >= o.from) &&
        (!o.to || operationsSharedForFlow.planDate(r) <= o.to),
    )
    .sort((a, b) => {
      if (o.scope !== 'open') return 0;
      const x = operationsSharedForFlow.planDate(a), y = operationsSharedForFlow.planDate(b);
      return x < y ? -1 : x > y ? 1 : 0;
    });
}

const wholeKind = (seen: string[]) => seen.filter((sql) => /^SELECT \* FROM flow_documents WHERE kind=\? ORDER BY/.test(sql));

test('GET /flow?withMetrics=1：分页回这一页、筛出多少、实际页码和总数；页码超出落到最后一页；不带 withMetrics 照旧回全部', async () => {
  const second = await readPage('/flow?withMetrics=1&kind=task&page=2&pageSize=50');
  assert.equal(second.rows.length, 50);
  assert.equal(second.filteredRecords, 120);
  assert.equal(second.totalRecords, 120);
  assert.equal(second.page, 2);
  assert.equal((await readPage('/flow?withMetrics=1&kind=task&page=99&pageSize=50')).page, 3);
  const all = await readDocs('/flow?kind=task');
  assert.equal(all.length, 120);
  assert.deepEqual(ids(second.rows), ids(all.slice(50, 100)), '不带条件的顺序和不分页的一样（日期新的在上）');
});

test('scope=open 只组装没办完的，和改前前端按“待处理”筛的逐条相同；不整类读单据', async () => {
  const all = await readDocs('/flow?kind=task');
  let open: FlowDocView[] = [];
  const { seen } = await readsOfAsync(f.store, async () => {
    open = await readDocs('/flow?kind=task&scope=open');
  });
  assert.deepEqual(ids(open).sort(), [...openIds].sort());
  assert.deepEqual(ids(open), ids(beforeFilter(all, { scope: 'open' })), '待处理按计划日先后排');
  assert.deepEqual(open, beforeFilter(all, { scope: 'open' }), '组装出来的单据（完工进度）和整类读的一样');
  assert.deepEqual(wholeKind(seen), [], '只读待处理时不整类读生产任务');
});

test('搜索、状态、计划日期、待处理 / 全部：服务端筛的和改前前端的筛法逐条相同', async () => {
  const all = await readDocs('/flow?kind=task');
  const cases = [
    { scope: 'all', q: '虚构加急' },
    { scope: 'open', q: '虚构加急' },
    { scope: 'all', q: 'SC-虚构-11' },
    { scope: 'all', state: '已完工' },
    { scope: 'all', state: '生产中' },
    { scope: 'open', state: '待生产' },
    { scope: 'all', from: '2026-10-03', to: '2026-10-05' },
    { scope: 'open', to: '2020-01-05' },
    { scope: 'all', from: '2099-01-01', q: '虚构加急' },
  ] as const;
  for (const c of cases) {
    const query = new URLSearchParams({ withMetrics: '1', kind: 'task', page: '1', pageSize: '200' });
    for (const [key, value] of Object.entries(c)) if (!(key === 'scope' && value === 'all')) query.set(key, value);
    const page = await readPage('/flow?' + query.toString());
    const expected = beforeFilter(all, c);
    assert.ok(expected.length > 0, JSON.stringify(c) + ' 造的数据要筛得出东西');
    assert.deepEqual(ids(page.rows), ids(expected), JSON.stringify(c));
    assert.equal(page.filteredRecords, expected.length, JSON.stringify(c));
  }
});

test('按计划日期筛先按计划日圈编号，不整类读', async () => {
  const { seen } = await readsOfAsync(f.store, () => readPage('/flow?withMetrics=1&kind=task&from=2026-10-03&to=2026-10-05&page=1'));
  assert.deepEqual(wholeKind(seen), []);
});

test('页头统计由服务端给：未完工、逾期、能登记完工的、待入库，待处理和全部两档一样；已归档那一档是 0（和改前一样）', async () => {
  const metrics = { open: 20, overdue: 10, completable: 20, waiting: 0 };
  assert.deepEqual((await readPage('/flow?withMetrics=1&kind=task&scope=open&page=1')).metrics, metrics);
  assert.deepEqual((await readPage('/flow?withMetrics=1&kind=task&page=1')).metrics, metrics);
  assert.deepEqual((await readPage('/flow?withMetrics=1&kind=task&archived=1&page=1')).metrics, { open: 0, overdue: 0, completable: 0, waiting: 0 });
  // 排产板不分页：没做完的全部加统计
  const board = await readPage('/flow?withMetrics=1&kind=task&scope=open');
  assert.equal(board.rows.length, 20);
  assert.equal(board.page, undefined);
});

test('到货页“已归档”档按仓库列表的规则分页（rules=warehouse），归档页按单据页规则', async () => {
  const warehouse = await readPage('/flow?withMetrics=1&kind=arrival&archived=1&rules=warehouse&page=1&pageSize=2');
  assert.equal(warehouse.filteredRecords, 3);
  assert.deepEqual(ids(warehouse.rows), [...archivedArrivals].reverse().slice(0, 2), '同一天的按编号新的在上');
  const searched = await readPage('/flow?withMetrics=1&kind=arrival&archived=1&rules=warehouse&q=GYS-%E8%99%9A%E6%9E%84-B&page=1');
  assert.deepEqual(ids(searched.rows), [archivedArrivals[1]]);
  const supplier = 's' + f.supplier.id;
  assert.equal((await readPage('/flow?withMetrics=1&kind=arrival&archived=1&rules=warehouse&party=' + supplier + '&page=1')).filteredRecords, 3);
  assert.equal((await readPage('/flow?withMetrics=1&kind=arrival&archived=1&rules=warehouse&party=c1&page=1')).filteredRecords, 0);
  const trash = await readPage('/flow?withMetrics=1&kind=arrival&archived=1&page=1');
  assert.deepEqual(ids(trash.rows), [...archivedArrivals].reverse());
  assert.equal((await h.get('/flow?kind=task&rules=warehouse')).status, 400, '到货、送货页的规则只认到货单、送货单');
});

test('totalRecords 是这一档没筛之前有几张：按日期、状态、搜索筛了也不变', async () => {
  const dated = await readPage('/flow?withMetrics=1&kind=task&from=2026-10-03&to=2026-10-05&page=1');
  assert.ok(dated.filteredRecords < 120, '造的数据要筛掉一些');
  assert.equal(dated.totalRecords, 120, '全部那一档');
  assert.equal((await readPage('/flow?withMetrics=1&kind=task&status=draft&page=1')).totalRecords, 120, '只看还没核对的也是全部那一档');
  assert.equal((await readPage('/flow?withMetrics=1&kind=task&scope=open&to=2020-01-05&page=1')).totalRecords, 20, '待处理那一档');
  const archived = await readPage('/flow?withMetrics=1&kind=arrival&archived=1&rules=warehouse&q=GYS-%E8%99%9A%E6%9E%84-B&page=1');
  assert.equal(archived.totalRecords, 3, '已归档那一档');
});

test('到货页“已归档”档：待入库时取消再归档的到货单（行上只记了采购明细）照样列出采购单号、能按采购单筛出', async () => {
  const g = flowFixture();
  const http = await startHttp(g.store);
  try {
    const p = orderedPurchase(g, clerk);
    const draft = p.receive('10', 'GYS-虚构-取消', { pending: true }).arrival;
    g.flow.cancel(draft.id, { version: draft.version, reason: '虚构取消', acknowledged: true }, clerk);
    archiveDoc(g.flow, draft.id, false, clerk, g.flow.get(draft.id).version);
    const page = async (path: string) => {
      const r = await http.get(path);
      assert.equal(r.status, 200, path);
      return pageSchema.parse(await r.json());
    };
    const base = '/flow?withMetrics=1&kind=arrival&archived=1&rules=warehouse&page=1';
    const listed = await page(base);
    assert.deepEqual(ids(listed.rows), [draft.id]);
    const line = listed.rows[0].kind === 'arrival' ? listed.rows[0].lines[0] : undefined;
    assert.deepEqual([line?.purchaseId, line?.purchaseNumber], [p.purchase.id, p.purchase.number], '采购单编号和单号按采购明细补上');
    assert.deepEqual(ids((await page(base + '&purchase=' + p.purchase.id)).rows), [draft.id], '按采购单筛得出');
    assert.equal((await page(base + '&purchase=' + (p.purchase.id + 1))).filteredRecords, 0, '别的采购单筛不出');
    assert.equal((await page(base + '&q=' + encodeURIComponent(p.purchase.number))).filteredRecords, 1, '按采购单号搜得到');
  } finally {
    await http.close();
    g.store.close();
  }
});
