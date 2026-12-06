// 订单状态由有效单据派生（modules/flow/server/rules/order-progress.ts、modules/sales/server/save-order.ts）：生产中、待发货、已发货跟着任务、完工、
// 送货走，分批做分批发、一张任务挂多张单、撤销和删除单据后回退；人工只定待确认、已确认、已取消。下一步见 modules/overview/tests/order-next-step.test.ts。
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { randomUUID } from 'node:crypto';
import { DatabaseMaintenanceService } from '../../modules/lifecycle/tests/lifecycle-support-fixture.js';
import { saveBusinessRecord } from '../../modules/sales/server/index.js';
import { localAdministratorActor, type Actor } from '../../modules/core/server/index.js';
import { closedOrder, deliverableOrder, effectiveOrder, salesForDataManagement, uncountedOrderStatuses } from '../../modules/sales/shared/index.js';
import { businessFixture, flowFixture, clerk, localAdmin, orderOf, trackedOrderOf } from '../support/flow-fixture.js';
import { rawInput, stackActor as actor, stackFixture } from '../support/stack-fixture.js';
import { documentCorrections } from '../../modules/flow/server/index.js';
import { superActor } from '../support/actor-fixture.js';
import { businessBase } from '../support/business-base-fixture.js';
import { forceOrderStatus } from '../../modules/sales/tests/sales-support-fixture.js';
import { revisionRows } from '../../modules/operations/tests/stock-changes-fixture.js';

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
  return { ...f, make };
}

test('订单逐行算未发、部分发货、已发完：待送货、取消、撤销的送货单不算；没有送货单的订单已发就是 0', () => {
  const f = flowFixture();
  try {
    const products = ['甲', '乙', '丙'].map((name) => f.base.product({ name: '虚构纸箱' + name }));
    const stocks = products.map((p) => {
      const s = f.base.finished(p, { name: p.name });
      f.stockIn('3000', s.id);
      return s;
    });
    const order = f.order(0, { lines: products.map((p, i) => ({ productId: p.id, quantity: [1000, 2000, 500][i], unit: '只', unitPriceCents: 100 })) });
    const current = () => trackedOrderOf(f.store, order.id);
    const delivery = (entries: [number, string][]) =>
      f.draft('delivery', {
        customerId: f.customer.id,
        lines: entries.map(([i, quantity]) => ({ orderId: order.id, orderLineId: order.lines[i].id, stockId: stocks[i].id, quantity })),
      });
    assert.equal(current().shippingProgress, '未发货');
    const draft = delivery([[0, '100']]);
    assert.equal(current().lines[0].shippedQuantity, 0, '待送货不算');
    f.flow.cancel(draft.id, { version: draft.version, reason: '取消', acknowledged: true }, clerk);
    const done = f.confirmId(
      delivery([
        [0, '1000'],
        [1, '500'],
      ]).id,
    );
    assert.deepEqual(current().lines.map((l) => l.shippingStatus), ['已发完', '部分发货', '未发货']);
    assert.deepEqual(current().lines.map((l) => l.remainingQuantity), [0, 1500, 500]);
    assert.deepEqual([current().shippingSummary?.completedLines, current().shippingProgress, current().status], [1, '部分发货', '待发货']);
    f.confirmId(
      delivery([
        [1, '1500'],
        [2, '500'],
      ]).id,
    );
    assert.deepEqual([current().shippingProgress, current().shippingSummary?.completedLines], ['已发完', 3]);
    f.flow.reverse(done.id, { version: done.version, reason: '撤销发货', acknowledged: true }, clerk);
    assert.deepEqual(current().lines.map((l) => l.shippedQuantity), [0, 1500, 500], '撤销的不算');
    const plain = trackedOrderOf(f.store, f.order(100).id);
    assert.deepEqual([plain.lines[0].shippedQuantity, plain.shippingProgress], [0, '未发货']);
  } finally {
    f.store.close();
  }
});

test('一张任务挂的另一张单改回了待确认：它的数量不算进要做的数，做够有效的那张就待发货', () => {
  const f = madeFixture();
  try {
    const a = f.order(100),
      b = f.order(50);
    f.make([a.id, b.id], '100');
    assert.equal(orderOf(f.store, a.id).status, '生产中', '两张都有效时要做 150');
    forceOrderStatus(f.store, b.id, '待确认');
    f.flow.recomputeAfterMaintenance([a.id, b.id]);
    assert.deepEqual([orderOf(f.store, a.id).status, orderOf(f.store, b.id).status], ['待发货', '待确认']);
  } finally {
    f.store.close();
  }
});

test('多产品订单只完工部分产品时仍是生产中；全部完工后才待发货', () => {
  const f = stackFixture();
  try {
    const fb = businessBase(actor, f.store).finished(f.pb, { ...rawInput, name: '成品B', kind: 'finished', unit: '只', productId: f.pb.id }),
      o = f.order([f.line(f.pa), f.line(f.pb)]);
    const a = f.task(o, f.pa);
    assert.equal(orderOf(f.store, o.id).status, '生产中');
    f.production(a.id, f.pa, f.fa, '100');
    assert.equal(orderOf(f.store, o.id).status, '生产中', '产品B尚未排产');
    const b = f.task(o, f.pb);
    f.production(b.id, f.pb, fb, '100');
    assert.equal(orderOf(f.store, o.id).status, '待发货');
  } finally {
    f.store.close();
  }
});

test('撤销完工或生产任务后，订单状态随单据回退；已取消的订单不被重算覆盖', () => {
  const f = stackFixture();
  try {
    const undo = (id: number) => f.flow.reverse(id, { version: f.flow.get(id).version, reason: '虚构冲销', acknowledged: true }, superActor());
    const o = f.order([f.line(f.pa)]),
      t = f.task(o, f.pa),
      done = f.production(t.id, f.pa, f.fa, '100');
    assert.equal(orderOf(f.store, o.id).status, '待发货');
    undo(done.id);
    assert.equal(f.flow.get(t.id, 'task').progress, 0);
    assert.equal(orderOf(f.store, o.id).status, '生产中');
    undo(t.id);
    assert.equal(orderOf(f.store, o.id).status, '已确认');
    const cancelled = f.order([f.line(f.pa)]),
      task = f.task(cancelled, f.pa);
    forceOrderStatus(f.store, cancelled.id, '已取消');
    undo(task.id);
    assert.equal(orderOf(f.store, cancelled.id).status, '已取消');
  } finally {
    f.store.close();
  }
});

test('谁都不能手工设置派生状态（本机管理员也不能）；有关联单据的订单手工改成“已确认”保存后仍按单据算成生产中，取消照常', () => {
  const f = stackFixture();
  try {
    const o = f.order([f.line(f.pa)]),
      update = (status: string, who: Actor) => {
        const current = trackedOrderOf(f.store, o.id);
        return saveBusinessRecord(
          f.store,
          { entity: 'orders', action: 'update', id: String(o.id), input: { ...current, status, version: current.version } },
          { source: 'manual-ui', operatorId: who.id, actor: who },
        );
      };
    assert.throws(() => update('已发货', actor), /自动更新/);
    assert.throws(() => update('已发货', localAdministratorActor(superActor())), /自动更新/);
    f.task(o, f.pa);
    assert.equal(orderOf(f.store, o.id).status, '生产中');
    assert.equal(update('已确认', actor).status, '生产中', '有任务在做，手工改成已确认也盖不住');
    assert.equal(update('已取消', actor).status, '已取消', '取消是人工决定，重算不动它');
  } finally {
    f.store.close();
  }
});

test('删除完工单后订单状态跟着重算，保留库存时改写流水要留修订', () => {
  const f = businessFixture();
  try {
    f.arrival('100');
    const done = f.production(f.task('1000').id, '1000');
    assert.equal(orderOf(f.store, f.order.id).status, '待发货');
    const service = new DatabaseMaintenanceService(f.store);
    const selection = { module: 'production', items: [{ id: done.id, version: f.flow.get(done.id).version }], inventoryPolicy: 'preserve' };
    const revisions = () => revisionRows(f.store).length;
    const before = revisions();
    service.delete({ ...selection, requestId: randomUUID(), deletionDigest: service.preview(selection, f.actor).digest }, f.actor, 's');
    assert.equal(orderOf(f.store, f.order.id).status, '生产中');
    assert.ok(revisions() > before, '保留的流水被改写，要留修订记录');
  } finally {
    f.store.close();
  }
});

test('删掉订单唯一的送货单、或把它改挂到别的订单，原订单按单据重算，不停在已发货', () => {
  // 删除：超级管理员按“库存改回”删掉这张送货单
  const f = flowFixture();
  try {
    f.stockIn('100');
    const o = f.order(100);
    const d = f.confirm('delivery', { customerId: f.customer.id, lines: [{ orderId: o.id, orderLineId: o.lines[0].id, stockId: f.finished.id, quantity: '100' }] });
    assert.equal(orderOf(f.store, o.id).status, '已发货');
    const svc = new DatabaseMaintenanceService(f.store),
      admin = superActor();
    const sel = { module: 'delivery', items: [{ id: d.id, version: f.flow.get(d.id).version }], inventoryPolicy: 'recalculate' };
    svc.delete({ ...sel, requestId: randomUUID(), deletionDigest: svc.preview(sel, admin).digest }, admin, 'b');
    assert.equal(orderOf(f.store, o.id).status, '已确认');
  } finally {
    f.store.close();
  }
  // 改挂：本机管理员更正 A 唯一的送货单，换挂到 B
  const local = localAdmin();
  const g = flowFixture(local);
  try {
    g.stockIn('200');
    const a = g.order(100),
      b = g.order(100);
    const sent = g.confirm('delivery', { customerId: g.customer.id, lines: [{ orderId: a.id, orderLineId: a.lines[0].id, stockId: g.finished.id, quantity: '100' }] });
    const v = { expectedVersion: g.flow.get(sent.id).version, reason: '虚构：挂错订单', lines: [{ index: 0, quantity: '100', orderLineId: b.lines[0].id }] };
    documentCorrections.correctDocument(g.store, sent.id, { ...v, previewDigest: documentCorrections.planCorrection(g.store, sent.id, v, local).previewDigest, requestId: randomUUID() }, local);
    assert.deepEqual([orderOf(g.store, a.id).status, orderOf(g.store, b.id).status], ['已确认', '已发货']);
  } finally {
    g.store.close();
  }
});

test('订单的三个共用判断：待确认、已取消不算数；还能送的只有已确认、生产中、待发货；已发货、已取消算结束', () => {
  const pick = (judge: (o: { status: string }) => boolean) => salesForDataManagement.statuses.filter((status) => judge({ status }));
  assert.deepEqual(pick(effectiveOrder), ['已确认', '生产中', '待发货', '已发货']);
  assert.deepEqual(pick(deliverableOrder), ['已确认', '生产中', '待发货']);
  assert.deepEqual(pick(closedOrder), ['已发货', '已取消']);
  // 财务的 SQL 用状态清单，和函数是同一个口径
  assert.deepEqual(pick((o) => !effectiveOrder(o)), [...uncountedOrderStatuses]);
});
