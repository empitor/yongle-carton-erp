// 单据列表 GET /flow 的“全部”“已归档”档（modules/flow/server/router.ts 的 flowList）：不搜索、不按状态筛时在 SQL 里数、取这一页的编号，
// 只组装这一页；搜索、按状态筛、另排序的在圈好的候选上核对。各种参数组合的回答和“整类组装再筛、再分页”的做法逐条相同（下面 expected），
// 而且不整类读单据。内存库、虚构数据。
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { pageRows } from '../../core/server/index.js';
import { isWholeArchivedRead } from '../../core/tests/core-support-fixture.js';
import { flowLists, flowStatus, type FlowDocView, type FlowKind } from '../shared/index.js';
import { flowStates } from '../shared/physical-flow.js';
import { writeFlowDocument } from '../server/documents/document-store.js';
import { storedDocument } from '../server/documents/read.js';
import { flowFixture, clerk } from '../../../tests/support/flow-fixture.js';
import { archiveDoc } from '../../../tests/support/receive-fixture.js';
import { startHttp } from '../../../tests/support/http-fixture.js';
import { planOf, readsOfAsync } from '../../../tests/support/sql-reads.js';
import { flowChanges } from './flow-changes-fixture.js';

const f = flowFixture();
let h: Awaited<ReturnType<typeof startHttp>>;

/** 一张已下达的生产任务：单据日期 date、计划日 plannedDate，计划 100 只 */
function task(i: number, date: string, plannedDate: string) {
  return flowChanges(f.store, clerk).confirmed('task', date, {
    plannedDate, productId: f.product.id, productName: f.product.name, quantity: '100', notes: i % 7 ? '' : '虚构加急',
  }, { number: 'SC-虚构-' + String(i).padStart(3, '0') });
}
/** 给任务登记一张已入库的完工（合格数 good），连同关联行（完工找任务走 flow_refs.task_id） */
function completion(taskId: number, date: string, good: string) {
  const id = flowChanges(f.store, clerk).confirmed('production', date, {
    taskId, productId: f.product.id, goodQuantity: good, operator: '虚构机台', materials: [{ stockId: f.raw.id, issued: '1' }],
  });
  f.store.db.prepare('INSERT INTO flow_refs(document_id,task_id) VALUES(?,?)').run(id, taskId);
  return id;
}
/** 只改单据状态（经 document-store 整份写回） */
const setStatus = (id: number, status: string) => writeFlowDocument(f.store, id, storedDocument(f.store, id), { status });
const archive = (id: number) => archiveDoc(f.flow, id, false, clerk, f.flow.get(id).version);

before(async () => {
  // 45 张任务：单据日期 5 天轮着来（同一天的按编号排）；计划日有逾期的、以后的；三分之一做完、三分之一做了一半，其余没开工
  for (let i = 0; i < 45; i++) {
    const day = '2026-09-0' + ((i % 5) + 1),
      id = task(i, day, i % 4 === 0 ? '2020-01-0' + ((i % 9) + 1) : '2099-03-0' + ((i % 9) + 1));
    const done = i % 3 === 0 ? completion(id, '2026-09-1' + (i % 10), '100') : i % 3 === 1 ? completion(id, '2026-09-2' + (i % 10), '50') : 0;
    // 做完的前几张连同它的完工单归档；有一张做了一半的另有待入库的完工
    if (done && i % 3 === 0 && i < 20) archive(id);
    if (done && i % 3 === 0 && i < 10) archive(done);
    if (i === 10) setStatus(completion(id, '2026-09-25', '30'), flowStatus.draft);
  }
  setStatus(task(90, '2026-09-03', '2099-04-01'), flowStatus.cancelled);
  setStatus(task(91, '2026-09-04', '2099-04-02'), flowStatus.reversed);
  // 到货单：一张归档
  for (const reference of ['GYS-虚构-A', 'GYS-虚构-B']) f.arrive(reference, '10');
  archive(f.arrive('GYS-虚构-C', '10').id);
  h = await startHttp(f.store);
  // archived=all 要超级管理员模式
  await h.enterSuperMode();
});
after(async () => {
  await h.close();
  f.store.close();
});

type Query = Record<string, string>;
/** 整类组装的单据（每种、带不带已归档的各组装一次；测试里只读不写，组装一次就够） */
const whole = new Map<string, FlowDocView[]>();
const listed = (kind: FlowKind | undefined, includeArchived: boolean) => {
  const key = kind + ':' + includeArchived;
  if (!whole.has(key)) whole.set(key, f.flow.list(kind, includeArchived));
  return whole.get(key) ?? [];
};
/**
 * 改前的做法：整类组装（带不带已归档的照这一档），按列表规则筛、排（rows），再分页；
 * 这一页（page）带这一档几张、页头统计（按全部没归档的算）
 */
function reference(query: Query) {
  const q = flowLists.querySchema.parse(query),
    archivedOnly = q.archived === '1',
    open = q.scope === 'open' && !archivedOnly;
  const tab = listed(q.kind, archivedOnly || q.archived === 'all').filter((d) => !archivedOnly || d.archived);
  const docs = tab.filter((d) => q.status !== 'draft' || d.status === flowStatus.draft);
  const rows = flowLists.rows(q.kind, docs, { archived: archivedOnly, scope: open ? 'open' : 'all', q: q.q, state: q.state, from: q.from ?? '', to: q.to ?? '' });
  const live = archivedOnly ? [] : listed(q.kind, false);
  const totalRecords = open ? live.filter(flowLists.isOpen).length : tab.length;
  return { rows, page: { ...pageRows(rows, query), totalRecords, metrics: flowLists.metrics(q.kind, live) } };
}
/** 接口该回的（按 JSON 来回一趟）：不带 withMetrics 回筛好的全部行，带了回这一页 */
function expected(query: Query) {
  const r = reference(query),
    json: unknown = JSON.parse(JSON.stringify(query.withMetrics === '1' ? r.page : r.rows));
  return json;
}
const pathOf = (query: Query) => '/flow?' + new URLSearchParams(query).toString();
async function answer(query: Query): Promise<unknown> {
  const r = await h.get(pathOf(query));
  assert.equal(r.status, 200, pathOf(query));
  return r.json();
}
/** 每种（不给种类的也算）、每个条件都和改前的做法比一遍 */
async function compare(filters: readonly Query[]) {
  for (const kind of kinds)
    for (const filter of filters) {
      const query: Query = { ...(kind ? { kind } : {}), ...filter };
      assert.deepEqual(await answer(query), expected(query), pathOf(query));
    }
}

const kinds: (FlowKind | undefined)[] = ['task', 'production', undefined];
const paged = (filter: Query, ...pages: Query[]) => pages.map((paging) => ({ withMetrics: '1', ...filter, ...paging }));
const first = { page: '1', pageSize: '7' },
  third = { page: '3', pageSize: '7' },
  beyond = { page: '99', pageSize: '7' };

test('“全部”“已归档”、连已归档的全部：这一页、筛出多少、页码、这一档几张、页头统计和整类组装再分页的逐条相同', async () => {
  const tabs: Query[] = [{}, { archived: '1' }, { archived: 'all' }];
  await compare(tabs.flatMap((tab) => paged(tab, first, third, beyond)));
  // 造的数据要有东西可比：全部、已归档都不是空的，翻到第三页也有
  assert.ok(reference({ kind: 'task', ...third }).page.rows.length === 7);
  assert.ok(reference({ kind: 'task', archived: '1' }).page.totalRecords >= 5);
});

test('按日期、只看待核对的：这一页、筛出多少、页码、这一档几张、页头统计和整类组装再分页的逐条相同', async () => {
  const tabs: Query[] = [{ from: '2026-09-02', to: '2026-09-03' }, { to: '2020-01-05' }, { from: '2099-01-01', archived: '1' }, { status: 'draft' }];
  await compare(tabs.flatMap((tab) => paged(tab, first, third)));
  assert.ok(reference({ kind: 'production', status: 'draft' }).page.filteredRecords === 1);
});

test('待处理、搜索、按状态筛、另排序、不分页、不带 withMetrics：和整类组装再筛的逐条相同', async () => {
  const filters: Query[] = [{ scope: 'open' }, { q: '虚构加急' }, { q: 'SC-虚构-01', archived: '1' }, { state: '生产中' }, { state: '已完工', archived: 'all' }, { state: '已入库' }, { sort: 'oldest' }];
  await compare(filters.flatMap((filter) => paged(filter, third)));
  await compare([...paged({}, {}), ...paged({ archived: '1' }, {}), {}, { archived: '1' }, { status: 'draft' }]);
});

/** 整类读单据的那句（不带编号、日期范围）；把一类归档编号整份读进来的那句（core 的 archivedIdsIn） */
const wholeKind = (seen: readonly string[]) => seen.filter((sql) => /^SELECT \* FROM flow_documents (WHERE kind=\? )?ORDER BY/.test(sql));
const allArchived = (seen: readonly string[]) => seen.filter(isWholeArchivedRead);

test('“全部”“已归档”档（含按日期、只看待核对的）不搜索、不按状态筛时不整类读单据，每种单据的归档编号最多读一遍，只组装这一页', async () => {
  const tabs: Query[] = [{}, { archived: '1' }, { archived: 'all' }, { from: '2026-09-02' }, { status: 'draft' }];
  for (const kind of kinds)
    for (const filter of tabs) {
      const query: Query = { withMetrics: '1', ...(kind ? { kind } : {}), ...filter, page: '1', pageSize: '5' };
      const { seen } = await readsOfAsync(f.store, () => answer(query));
      assert.deepEqual(wholeKind(seen), [], pathOf(query));
      assert.ok(allArchived(seen).length <= (kind ? 1 : 4), pathOf(query) + ' 读了 ' + allArchived(seen).length + ' 遍归档编号');
    }
});

/** 带 withMetrics 翻到第二页时取一页编号的那句（只有一句）的查询计划 */
async function pagePlan(query: Query) {
  const { seen } = await readsOfAsync(f.store, () => answer({ withMetrics: '1', ...query, page: '2', pageSize: '5' }));
  const paged = seen.filter((sql) => sql.endsWith(' LIMIT ? OFFSET ?'));
  assert.equal(paged.length, 1, JSON.stringify(query));
  return planOf(f.store, paged[0]);
}
/** 按归档筛用的归档编号在整句开头物化一次、各段共用，不连核心的归档标记表 */
const archivedOnce = (plan: string) => plan.split('MATERIALIZE archived').length === 2 && !plan.includes('record_lifecycle');

test('没另圈的一档（全部、已归档、连已归档的全部）取一页编号按每种单据、每个状态分段归并：走 (kind,status,date) 索引，不扫表、不把整档排一遍', async () => {
  // 分段用的状态就是建表枚举的那几个，少一个那种状态的单据就进不了这一页
  assert.deepEqual(Object.values(flowStatus).sort(), Object.keys(flowStates).sort());
  const queries: Query[] = [{ kind: 'task' }, { kind: 'production', archived: '1' }, { kind: 'production', archived: 'all' }, {}];
  for (const query of queries) {
    const plan = await pagePlan(query);
    assert.match(plan, /MERGE \(UNION ALL\)/, plan);
    assert.doesNotMatch(plan, /TEMP B-TREE|SCAN flow_documents/, plan);
    assert.ok(archivedOnce(plan), plan);
  }
});

test('按日期、只看待核对圈过的：从圈到的编号出发按主键找、只排这些，不扫表', async () => {
  const queries: Query[] = [{ kind: 'task', from: '2026-09-02' }, { kind: 'production', archived: '1', status: 'draft' }, { status: 'draft' }];
  for (const query of queries) {
    const plan = await pagePlan(query);
    assert.match(plan, /SEARCH flow_documents USING INTEGER PRIMARY KEY/, plan);
    assert.ok(archivedOnce(plan), plan);
    assert.doesNotMatch(plan, /SCAN flow_documents/, plan);
  }
});
