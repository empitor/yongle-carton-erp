// 今日页略过读不出来的记录以后，不按“少了那条”去推订单的下一步（审查 ②b 必须改 1）：一张订单挂的生产任务、采购单、
// 待送货单或它的产品的成品库存有被略过的，这张订单不进按下一步分的几栏（todo、unscheduled、ready），不叫人重复订料、排产、
// 送货；别的订单照常。被略过的照旧待记出错记录，页面不提示。内存库、虚构数据，坏数据经表主人的夹具造。
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { test, type TestContext } from 'node:test';
import { storedData } from '../../core/server/index.js';
import { flowActions } from '../../flow/server/index.js';
import { flowChanges } from '../../flow/tests/flow-changes-fixture.js';
import { OperationsService } from '../../operations/server/index.js';
import { corruptPurchaseLineDocuments, tamperStockItemDocument } from '../../operations/tests/stock-changes-fixture.js';
import { workbenchFixture } from '../../../tests/support/flow-fixture.js';
import { actor } from '../../../tests/support/actor-fixture.js';
import { buildToday } from '../server/workbench.js';

const date = '2026-10-29';

/** 工作台夹具（订单挂着生产任务和待订货的采购单），另加一张同产品、什么都没挂的订单 */
function scene(t: TestContext) {
  t.mock.method(console, 'error', () => {});
  const f = workbenchFixture(actor);
  t.after(() => f.store.close());
  const other = f.base.order(f.customer, [f.base.line(f.product, 30)], { orderDate: date, deliveryDate: '2026-11-05' });
  return { f, other, spoil: flowChanges(f.store, actor) };
}
type Scene = ReturnType<typeof scene>;

/** 按下一步分的几栏里各有哪些订单 */
function placed(s: Scene) {
  const today = buildToday(s.f.store, date),
    ids = (rows: { id: number }[]) => rows.map((r) => r.id).sort((a, b) => a - b);
  return { todo: ids(today.todo), unscheduled: ids(today.unscheduled), ready: ids(today.ready) };
}

/** 跳过以后还没记进出错记录的条数 */
function newlySkipped(s: Scene) {
  let n = 0;
  storedData.recordSkips(s.f.store.db, { record: () => void n++ }, { account: null, operation: '测试' });
  return n;
}

test('生产任务读不出来：挂它的订单不按“还没排产”列，别的订单照常', (t) => {
  const s = scene(t);
  assert.deepEqual(placed(s), { todo: [s.other.id], unscheduled: [s.other.id], ready: [] }, '好的时候订单已排产，不在待办里');
  s.spoil.tamper('flow_documents', s.f.task.id, '$.bogus', 1);
  assert.deepEqual(placed(s), { todo: [s.other.id], unscheduled: [s.other.id], ready: [] });
  assert.equal(newlySkipped(s), 1, '略过的照旧待记出错记录');
});

test('采购单读不出来：挂它的订单不按“还没订料”列，别的订单照常', (t) => {
  const s = scene(t);
  const linked = s.f.ops.savePurchase({
    supplierId: s.f.purchase.supplierId, customerOrderId: s.other.id, orderDate: date, expectedDate: '2026-11-02', status: '待订货',
    lines: [{ ...s.f.raw, stockItemId: s.f.raw.id, quantity: '300', unitPrice: '1', priceBasis: 'quantity' }],
  }, actor);
  const steps = () => buildToday(s.f.store, date).todo.map((r) => [r.id, r.step.kind]);
  assert.deepEqual(steps(), [[s.other.id, 'schedule']], '好的时候已关联采购单，只差排产');
  corruptPurchaseLineDocuments(s.f.store, linked.id);
  assert.deepEqual(placed(s), { todo: [], unscheduled: [], ready: [] });
  assert.equal(newlySkipped(s), 1);
});

/** 订单挂的生产任务全部完工入库（100 只），返回建出来的成品库存品 */
function completeTask(s: Scene) {
  new flowActions.ProductionCompletion(s.f.store).execute({
    requestId: randomUUID(), taskIds: [s.f.task.id], date, operator: '虚构', allocation: 'shared-proportional',
    materials: [{ stockId: s.f.raw.id, unit: '张', issued: '5', returned: '0' }],
    quantities: [{ taskId: s.f.task.id, goodQuantity: '100', scrapQuantity: '0' }],
  }, actor);
  const stock = new OperationsService(s.f.store).views.items().find((i) => i.kind === 'finished');
  assert.ok(stock, '完工入库建了成品库存');
  return stock;
}

test('成品库存品读不出来：订了这种产品的订单都不按“没库存”推订料、排产', (t) => {
  const s = scene(t);
  const stock = completeTask(s);
  // 好的时候：订单 100 只有货可发；另一张订单分不到货、要排产
  assert.deepEqual(placed(s), { todo: [s.f.order.id, s.other.id], unscheduled: [s.other.id], ready: [s.f.order.id] });
  tamperStockItemDocument(s.f.store, stock.id, '$.bogus', 1);
  assert.deepEqual(placed(s), { todo: [], unscheduled: [], ready: [] });
  assert.equal(newlySkipped(s), 1);
});

test('待送货单读不出来：挂它的订单和同产品分库存的订单都不按缺的推下一步', (t) => {
  const s = scene(t);
  const stock = completeTask(s);
  const line = { stockId: stock.id, orderId: s.f.order.id, orderLineId: s.f.order.lines[0].id, quantity: '50' };
  const draft = s.f.flow.save('delivery', { date, customerId: s.f.customer.id, lines: [line] }, actor);
  // 好的时候：订单 50 只排进了待送货单、余下 50 只有货可发；另一张订单分不到货、要排产
  assert.deepEqual(placed(s), { todo: [s.f.order.id, s.other.id], unscheduled: [s.other.id], ready: [s.f.order.id] });
  s.spoil.tamper('flow_documents', draft.id, '$.bogus', 1);
  assert.deepEqual(placed(s), { todo: [], unscheduled: [], ready: [] });
  assert.equal(newlySkipped(s), 1);
});
