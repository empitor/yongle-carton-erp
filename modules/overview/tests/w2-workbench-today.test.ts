// 今日工作台队列与月度汇总（modules/overview/server/workbench.ts 的 buildToday）：待送货占位、分批生产发货、库存分配与含归档月度统计。
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { z } from 'zod';
import type { Store } from '../../core/server/index.js';
import { readFinance } from '../../finance/tests/sockets/finance-for-assistant-read.js';
import { changeLifecycle } from '../../lifecycle/tests/lifecycle-support-fixture.js';
import { sales } from '../../sales/server/index.js';
import { trackedOrder } from '../../sales/tests/sales-support-fixture.js';
import { orderDisplayStatus } from '../../sales/shared/index.js';
import { relatedBusiness } from '../server/related-business.js';
import { buildToday } from '../server/workbench.js';
import { orderNextSteps } from '../shared/index.js';
import { maker } from '../../../tests/finance/finance-fixture.js';
import { flowFinance } from '../../../tests/finance/finance-flow-fixture.js';
import { businessFixture, clerk, flowFixture, orderOf, trackedOrderOf } from '../../../tests/support/flow-fixture.js';
import { startTestApp } from '../../../tests/support/http-fixture.js';
import { readAs } from '../../../tests/support/read-result.js';
import { archiveDoc } from '../../../tests/support/receive-fixture.js';
import { stackActor, stackFixture } from '../../../tests/support/stack-fixture.js';

const yuanToCents = (yuan: string) => Math.round(Number(yuan) * 100);
const monthlyOrderedCents = (store: Store, period: string) =>
  yuanToCents(readAs(readFinance(store, maker, 'finance.monthly', { period }), { ordered: z.string() }).ordered);

/** flowFixture 加纸板 100 张；make(订单, 数量) 安排一张任务并全部完工入库 */
function madeFixture() {
  const f = flowFixture();
  f.arrive('虚构备料', '100');
  const make = (orderIds: number[], quantity: string) => {
    const task = f.task({ productId: f.product.id, quantity, unit: '只', orderIds, plannedDate: '2026-10-27' });
    f.confirm('production', {
      taskId: task.id,
      productId: f.product.id,
      finishedStockId: f.finished.id,
      goodQuantity: quantity,
      operator: '虚构员工',
      materials: [{ stockId: f.raw.id, issued: '1', returned: '0' }],
    });
    return task;
  };
  const twoLines = (quantities: number[]) =>
    f.order(0, { lines: quantities.map((quantity) => ({ productId: f.product.id, quantity, unit: '只', unitPriceCents: 100 })) });
  const unscheduled = (id: number) => buildToday(f.store, '2026-10-27').unscheduled.some((o) => o.id === id);
  return { ...f, make, twoLines, unscheduled };
}

test('待送货单已经占了的数量不算缺口：有待送货单的不再提醒排产，交期晚的那张分到剩下的库存能发', () => {
  const f = stackFixture();
  try {
    const a = f.order([f.line(f.pa, 100)]),
      b = f.order([f.line(f.pa, 50)]);
    f.production(null, f.pa, f.fa, '150');
    const arranged = sales.records(f.store).order(a.id);
    assert.ok(arranged);
    // a 已经安排了一张待送货单，把 100 只占住了（可用库存只剩 50）
    f.flow.save(
      'delivery',
      { date: '2026-10-05', customerId: f.customer.id, lines: [{ orderId: a.id, orderLineId: arranged.lines[0].id, stockId: f.fa.id, quantity: '100' }] },
      stackActor,
    );
    const steps = (id: number) => {
      const current = trackedOrder(f.store, id);
      assert.ok(current);
      return orderNextSteps(current, relatedBusiness(f.store, 'orders', id)).steps.map((x) => x.kind);
    };
    assert.deepEqual(steps(a.id), ['confirm_delivery'], '只剩把待送货单送出去，不提醒排产');
    assert.ok(steps(b.id).includes('delivery') && !steps(b.id).includes('schedule'), 'b 用剩下的 50 只就能发');
    const today = buildToday(f.store, '2026-10-06');
    assert.equal(today.todo.find((t) => t.id === a.id), undefined, 'a 只在“可发货”的待送货单那一行出现');
    assert.equal(today.todo.find((t) => t.id === b.id)?.group, 'ship');
    assert.equal(today.draftDeliveries.length, 1);
  } finally {
    f.store.close();
  }
});

test('分批做分批发：今天做一半发一半是部分发货，明天做完发完才是已发货', () => {
  const f = businessFixture();
  const date = '2026-10-27';
  try {
    const order = () => trackedOrderOf(f.store, f.order.id);
    const shown = () => orderDisplayStatus(order());
    const today = () => buildToday(f.store, date);
    const has = (rows: readonly { id: number }[]) => rows.some((o) => o.id === f.order.id);
    const steps = () => orderNextSteps(order(), { tasks: f.flow.list('task'), stocks: f.ops.views.items(), deliveries: [], purchases: [] }).steps;
    const ship = (quantity: string) =>
      f.confirm('delivery', { customerId: f.customer.id, lines: [{ orderId: f.order.id, orderLineId: f.order.lines[0].id, stockId: f.finished.id, quantity }] });
    f.arrival('100');
    const first = f.task('500');
    f.production(first.id, '500');
    assert.equal(shown(), '生产中', '订单要 1000，只做了 500');
    assert.ok(has(today().ready), '做好一批就能发，不用等全部做完');
    assert.ok(has(today().unscheduled), '还差 500 没排');

    ship('500');
    assert.equal(order().shippingProgress, '部分发货');
    assert.equal(shown(), '部分发货');
    assert.equal(has(today().ready), false, '货发完了，没有可发的');
    assert.ok(has(today().unscheduled), '发了一半，剩下的还没排');
    assert.equal(steps().find((s) => s.kind === 'schedule')?.params?.quantity, '500', '预填还差的数量');

    const second = f.task('500');
    assert.equal(has(today().unscheduled), false, '排上了就不再提醒');
    assert.equal(steps().some((s) => s.kind === 'schedule'), false);
    assert.equal(shown(), '部分发货', '第二批在做，仍然是发了一半');

    f.production(second.id, '500');
    assert.equal(order().status, '待发货');
    assert.equal(shown(), '部分发货');
    assert.ok(has(today().ready));

    ship('500');
    assert.equal(order().status, '已发货');
    assert.equal(shown(), '已发货');
  } finally {
    f.store.close();
  }
});

test('同产品两行各 100，只做了 100：不算做完，要提醒再排 100', () => {
  const f = madeFixture();
  try {
    const o = f.twoLines([100, 100]);
    f.make([o.id], '100');
    assert.equal(orderOf(f.store, o.id).status, '生产中');
    assert.ok(f.unscheduled(o.id));
    const related = { tasks: f.flow.list('task'), stocks: f.ops.views.items(), deliveries: [], purchases: [] };
    const current = trackedOrderOf(f.store, o.id);
    assert.ok(current);
    const schedule = orderNextSteps(current, related).steps.filter((s) => s.kind === 'schedule');
    assert.equal(schedule.length, 1, '同一产品只提醒一次');
    assert.equal(schedule[0].params?.quantity, '100');
  } finally {
    f.store.close();
  }
});

test('一张任务挂两张单，各要 100 只做了 100：两张都不算做完；做够 200 才算；今日把库存先分给先建的那张', () => {
  const f = madeFixture();
  try {
    const a = f.order(100),
      b = f.order(100);
    f.make([a.id, b.id], '100');
    assert.deepEqual([orderOf(f.store, a.id).status, orderOf(f.store, b.id).status], ['生产中', '生产中']);
    // 做好的 100 只只够一张：交期一样时先建的 a 分到库存能先发，b 还要再排 100
    assert.ok(!f.unscheduled(a.id) && f.unscheduled(b.id));
    const today = buildToday(f.store, '2026-10-27');
    assert.equal(today.todo.find((t) => t.id === a.id)?.group, 'ship');
    const bTodo = today.todo.find((t) => t.id === b.id);
    assert.ok(bTodo);
    assert.ok(bTodo.step.params);
    // 今日直接照这一步打开窗口：带着按分配算出的缺口，而不是点开后自己重算成“建送货单”
    assert.deepEqual([bTodo.group, bTodo.step.kind, bTodo.step.params.quantity], ['schedule', 'schedule', '100']);
    f.make([a.id, b.id], '100');
    assert.deepEqual([orderOf(f.store, a.id).status, orderOf(f.store, b.id).status], ['待发货', '待发货']);
  } finally {
    f.store.close();
  }
});

test('月度统计算上已归档的：发完货归档的订单、送货单和取消后归档的采购单照算，今日页、经营概况和财务的接单同一个数；列表不带已归档的', async () => {
  const t = await flowFinance();
  try {
    const { f, order } = t;
    const delivery = t.deliver('100');
    const cancelled = f.ops.savePurchase(
      { supplierId: f.supplier.id, orderDate: '2026-10-02', status: '已取消', lines: [{ stockItemId: f.raw.id, name: f.raw.name, unit: '张', quantity: '5', priceBasis: 'quantity' }] },
      clerk,
    );
    const shippedBefore = buildToday(f.store, '2026-10-31').summary.monthShippedAmount;
    archiveDoc(f.flow, delivery.id, false, clerk, f.flow.get(delivery.id).version);
    const archive = (entity: 'orders' | 'purchases', id: number, version: number) =>
      assert.ok(changeLifecycle(f.store, entity, { action: 'archive', items: [{ id, version }] }, clerk).results[0].success, entity);
    archive('orders', order.id, orderOf(f.store, order.id).version);
    archive('purchases', cancelled.id, cancelled.version);
    // 已归档的待确认、已取消订单照样不算接单
    for (const status of ['待确认', '已取消']) {
      const extra = f.order(30, { orderDate: '2026-10-05', status });
      archive('orders', extra.id, extra.version);
    }
    const today = buildToday(f.store, '2026-10-31');
    assert.deepEqual([today.summary.monthOrderCents, today.summary.monthShippedAmount], [10000, shippedBefore]);
    const app = await startTestApp(f.store);
    const overview = await (async () => {
      try {
        const answer = await fetch(app.api + '/dashboard?start=2026-10-01&end=2026-10-31');
        assert.equal(answer.status, 200);
        return readAs(await answer.json(), {
          count: z.number(), amountCents: z.number(), recentOrders: z.array(z.unknown()),
          byStatus: z.array(z.object({ status: z.string(), count: z.number(), archived: z.number() })),
          overview: z.object({
            orders: z.object({ total: z.number(), archived: z.number() }),
            purchases: z.object({ total: z.number(), archived: z.number(), recent: z.array(z.object({ id: z.number() })) }),
          }),
        });
      } finally {
        await app.close();
      }
    })();
    assert.deepEqual([overview.count, overview.amountCents], [1, 10000], '有效订单只有发完货的那张');
    assert.deepEqual([overview.overview.orders.total, overview.overview.orders.archived], [3, 3], '订单总数含已归档 3 张');
    const archivedByStatus = Object.fromEntries(overview.byStatus.map((s) => [s.status, [s.count, s.archived]]));
    assert.deepEqual([archivedByStatus['已发货'], archivedByStatus['待确认'], archivedByStatus['已取消']], [[1, 1], [1, 1], [1, 1]]);
    assert.deepEqual([overview.overview.purchases.total, overview.overview.purchases.archived], [2, 1], '期间采购单含取消后归档的那张');
    assert.equal(monthlyOrderedCents(f.store, '2026-10'), overview.amountCents);
    assert.deepEqual([overview.recentOrders.length, overview.overview.purchases.recent.map((p) => p.id).includes(cancelled.id)], [0, false]);
  } finally {
    t.f.store.close();
  }
});
