// 已知问题第 3 条：今日、经营概况读到内容坏了的记录（单据、采购明细、库存品、订货单的到货安排）不再整页 500——
// 那条略过不列、别的照常，接口记一条出错记录（同一条只记一次，在库里改好后照常读）；读单张、列表之外照常报错，
// 不悄悄少一张。跳过的界限见 modules/core/server/diagnostics/stored-data.ts 开头。内存库、虚构数据。
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { test, type TestContext } from 'node:test';
import { z } from 'zod';
import { ProblemLog, StoredDataError, storedData } from '../../core/server/index.js';
import { flowActions } from '../../flow/server/index.js';
import { flowChanges, flowDocumentRow } from '../../flow/tests/flow-changes-fixture.js';
import { OperationsService } from '../../operations/server/index.js';
import {
  tamperBatchSchedule,
  tamperPurchaseLineDocuments,
  tamperStockItemDocument,
} from '../../operations/tests/stock-changes-fixture.js';
import { workbenchFixture } from '../../../tests/support/flow-fixture.js';
import { actor } from '../../../tests/support/actor-fixture.js';
import { shipOnDocDate } from '../../../tests/support/ship-date.js';
import { startTestApp } from '../../../tests/support/http-fixture.js';
import { must } from '../../../tests/support/read-result.js';
import { readsOf } from '../../../tests/support/sql-reads.js';
import { buildToday } from '../server/workbench.js';
import { orderDashboard } from '../server/dashboard.js';

const date = '2026-10-29';

/** 工作台夹具加上：完工入库的成品、一张已发货和一张草稿送货单；采购单已订货（建了订货单） */
function scene(t: TestContext) {
  t.mock.method(console, 'error', () => {});
  const f = workbenchFixture(actor);
  t.after(() => f.store.close());
  new flowActions.ProductionCompletion(f.store).execute({
    requestId: randomUUID(), taskIds: [f.task.id], date, operator: '虚构', allocation: 'shared-proportional',
    materials: [{ stockId: f.raw.id, unit: '张', issued: '5', returned: '0' }],
    quantities: [{ taskId: f.task.id, goodQuantity: '50', scrapQuantity: '0' }],
  }, actor);
  const views = new OperationsService(f.store).views;
  const stock = views.items().find((s) => s.kind === 'finished');
  assert.ok(stock, '完工入库建了成品库存');
  const line = { stockId: stock.id, orderId: f.order.id, orderLineId: f.order.lines[0].id, quantity: '10' };
  const shipped = f.flow.save('delivery', { date, customerId: f.customer.id, lines: [line] }, actor);
  f.base.check(shipped, shipOnDocDate(f.flow, shipped.id), actor);
  const draft = f.flow.save('delivery', { date, customerId: f.customer.id, lines: [line] }, actor);
  f.ops.savePurchase({ ...f.purchase, version: f.purchase.version, status: '已订货' }, actor, f.purchase.id);
  const batch = views.batchOfPurchase(f.purchase.id);
  assert.ok(batch, '订货时建了订货单');
  // 多一个库里结构没有的字段：内容还是 JSON，按结构读不出来
  const spoil = {
    document: (id: number) => flowChanges(f.store, actor).tamper('flow_documents', id, '$.bogus', 1),
    purchaseLines: (purchaseId: number) => tamperPurchaseLineDocuments(f.store, purchaseId, '$.bogus', 1),
    stock: (id: number) => tamperStockItemDocument(f.store, id, '$.bogus', 1),
    schedule: (id: number) => tamperBatchSchedule(f.store, id, [{ bogus: 1 }]),
  };
  return { f, views, stock, shipped, draft, batch, spoil };
}
type Scene = ReturnType<typeof scene>;

/** 跳过以后还没记进出错记录的那几句；记过的下次不再给 */
function newlySkipped(s: Scene) {
  const got: string[] = [];
  storedData.recordSkips(s.f.store.db, { record: (e) => void got.push(e.message) }, { account: null, operation: '测试' });
  return got;
}

const pages = { 今日: (s: Scene) => buildToday(s.f.store, date), 经营概况: (s: Scene) => orderDashboard(s.f.store, {}) };
/** 每种坏记录、读到它的页面、出错记录里写明是哪条 */
const cases: { name: string; on: (keyof typeof pages)[]; spoil: (s: Scene) => void; label: (s: Scene) => string }[] = [
  { name: '生产任务', on: ['今日'], spoil: (s) => s.spoil.document(s.f.task.id), label: (s) => `生产任务 ${s.f.task.number} 的内容` },
  { name: '已发货的送货单', on: ['今日', '经营概况'], spoil: (s) => s.spoil.document(s.shipped.id), label: (s) => `送货单 ${s.shipped.number} 的内容` },
  { name: '草稿送货单', on: ['今日'], spoil: (s) => s.spoil.document(s.draft.id), label: (s) => `送货单 ${s.draft.number} 的内容` },
  { name: '采购明细', on: ['今日', '经营概况'], spoil: (s) => s.spoil.purchaseLines(s.f.purchase.id), label: (s) => `采购单 ${s.f.purchase.number} 的一行明细的内容` },
  { name: '原材料库存品', on: ['经营概况'], spoil: (s) => s.spoil.stock(s.f.raw.id), label: (s) => `库存品 ${s.f.raw.name} 的内容` },
  { name: '成品库存品', on: ['今日', '经营概况'], spoil: (s) => s.spoil.stock(s.stock.id), label: (s) => `库存品 ${s.stock.name} 的内容` },
  { name: '订货单的到货安排', on: ['今日'], spoil: (s) => s.spoil.schedule(s.batch.id), label: (s) => `订货单 ${s.batch.number} 的到货安排` },
];

for (const c of cases)
  for (const page of c.on)
    test(`${page}：${c.name}的内容读不出来，略过那条照常回答，待记一条写明是哪条`, (t) => {
      const s = scene(t);
      c.spoil(s);
      pages[page](s);
      const got = newlySkipped(s);
      assert.equal(got.length, 1);
      assert.ok(got[0].startsWith(c.label(s)), got[0]);
      assert.match(got[0], /读不出来，页面上先略过它；请联系维护人员在库里改好。$/);
    });

test('今日：坏的那张送货单不列，另一张照常列', (t) => {
  const s = scene(t);
  const ids = (today: ReturnType<typeof buildToday>) => [today.draftDeliveries.map((d) => d.id), today.schedule.deliveries.map((d) => d.id)];
  s.spoil.document(s.draft.id);
  assert.deepEqual(ids(buildToday(s.f.store, date)), [[], [s.shipped.id]]);
  const other = scene(t);
  other.spoil.document(other.shipped.id);
  assert.deepEqual(ids(buildToday(other.f.store, date)), [[other.draft.id], [other.draft.id]]);
});

test('经营概况最近流水：坏库存品的流水略过后接着往下取，照样凑满 8 条，坏的那个库存品记一条出错记录', (t) => {
  const s = scene(t);
  // 原材料再进 9 笔，日期都比完工、送货早：最新的几笔是坏掉的成品库存的
  let version = must(s.views.items(false, s.f.raw.id)[0], '原材料在库里').version;
  for (let i = 1; i <= 9; i++)
    version = s.f.ops.move(s.f.raw.id, {
      action: 'in', quantity: '1', date: '2026-10-1' + i, notes: '虚构补入库', acknowledged: true, requestId: randomUUID(), expectedVersion: version,
    }, actor).item.version;
  const newest = s.views.movements({}, { limit: 8 }).map((m) => m.itemName);
  assert.ok(newest.slice(0, 2).every((name) => name === s.stock.name), '最新的两笔是成品库存的');
  s.spoil.stock(s.stock.id);
  const shown = orderDashboard(s.f.store, {}).overview.movements;
  assert.equal(shown.length, 8);
  assert.ok(shown.every((m) => m.item_id !== s.stock.id), '坏的那个库存品的流水不列');
  const got = newlySkipped(s);
  assert.equal(got.length, 1);
  assert.ok(got[0].startsWith(`库存品 ${s.stock.name} 的内容`), got[0]);
  // 再打开：已知坏的库存品在 SQL 里排除，最近流水只取一回（不按段往下翻它的流水）
  const again = readsOf(s.f.store, () => orderDashboard(s.f.store, {}));
  assert.deepEqual(again.result.overview.movements.map((m) => m.id), shown.map((m) => m.id));
  assert.equal(again.seen.filter((sql) => sql.includes('m.item_id NOT IN')).length, 1);
});

test('列表、汇总之外照常报错：读单张、写入共用的读取、在略过范围里读单张，都不悄悄少一张', (t) => {
  const s = scene(t),
    db = s.f.store.db;
  s.spoil.document(s.f.task.id);
  s.spoil.purchaseLines(s.f.purchase.id);
  s.spoil.stock(s.f.raw.id);
  assert.throws(() => s.f.flow.get(s.f.task.id), StoredDataError);
  assert.throws(() => s.f.flow.list('task'), StoredDataError);
  assert.throws(() => storedData.skipUnreadable(db, () => s.f.flow.get(s.f.task.id)), StoredDataError);
  assert.throws(() => s.views.purchases(false, [s.f.purchase.id]), StoredDataError);
  assert.throws(() => s.views.batch(s.batch.id), StoredDataError);
  assert.throws(() => s.views.items(), StoredDataError);
  const other = scene(t);
  other.spoil.schedule(other.batch.id);
  assert.throws(() => other.views.openBatches(), StoredDataError);
  assert.throws(() => other.views.batch(other.batch.id), StoredDataError);
  assert.deepEqual([newlySkipped(s), newlySkipped(other)], [[], []], '报错的不算略过，不记');
});

test('采购单列表：按明细文字找时坏的那张不列、别的照常；同一条明细列表和这一页都碰上也只记一次', (t) => {
  const s = scene(t);
  const good = s.f.ops.savePurchase({
    supplierId: s.f.purchase.supplierId, orderDate: date, expectedDate: '2026-11-02', status: '待订货',
    lines: [{ ...s.f.raw, stockItemId: s.f.raw.id, quantity: '10', unitPrice: '1', priceBasis: 'quantity' }],
  }, actor);
  // 明细文字本身坏了：按文字找时就读不出来
  tamperPurchaseLineDocuments(s.f.store, s.f.purchase.id, '$.name', 5);
  assert.deepEqual(s.views.purchaseListRows(false, true).map((p) => p.id), [good.id]);
  assert.deepEqual(s.views.purchasePage(false, [s.f.purchase.id, good.id]).map((p) => p.id), [good.id]);
  assert.equal(newlySkipped(s).length, 1);
});

test('接口：今日、经营概况照常回答，每条坏记录只记一次出错记录；在库里改好后照常列，再坏再记', async (t) => {
  const s = scene(t),
    problems = new ProblemLog();
  t.after(() => problems.close());
  const app = await startTestApp(s.f.store, { problems });
  t.after(() => app.close());
  const original = flowDocumentRow(s.f.store, s.draft.id)?.document;
  assert.ok(original, '草稿送货单在库里');
  const drafts = async () => {
    const answer = await fetch(app.api + '/business/today');
    assert.equal(answer.status, 200);
    return z.object({ draftDeliveries: z.array(z.object({ id: z.number() })) }).parse(await answer.json()).draftDeliveries.map((d) => d.id);
  };
  const logged = () => problems.list().items;
  s.spoil.document(s.draft.id);
  s.spoil.purchaseLines(s.f.purchase.id);
  assert.deepEqual(await drafts(), []);
  assert.equal((await fetch(app.api + '/dashboard')).status, 200);
  assert.deepEqual(await drafts(), []);
  assert.deepEqual(
    logged().map((p) => [p.operation, p.category, p.account, p.status]),
    [['汇总今日和经营概况', '出错', '未登录', 500], ['汇总今日和经营概况', '出错', '未登录', 500]],
  );
  const messages = logged().map((p) => p.message);
  for (const label of [`送货单 ${s.draft.number} 的内容`, `采购单 ${s.f.purchase.number} 的一行明细的内容`])
    assert.ok(messages.some((m) => m.startsWith(label)), label);
  flowChanges(s.f.store, actor).tamper('flow_documents', s.draft.id, '$', JSON.parse(original)); // 在库里整份改回原样
  assert.deepEqual(await drafts(), [s.draft.id]);
  assert.equal(logged().length, 2);
  s.spoil.document(s.draft.id);
  assert.deepEqual(await drafts(), []);
  assert.equal(logged().length, 3);
});
