// 订单和采购单的“下一步”（modules/overview/shared/order-next-step.ts）、履约链（order-chain.ts）、订料预填（modules/operations/web/purchase-seed.ts）：
// 只按已有单据和库存判断。前面是纯函数，后面几条按真实单据算（待送货单占的数量）。全部是虚构数据。
import { trackedOrder } from '../../modules/sales/server/index.js';

import test from 'node:test';
import assert from 'node:assert/strict';
import { orderNextSteps } from '../../modules/overview/shared/index.js';
import { orderChain } from '../../modules/sales/shared/index.js';
import { purchaseNextSteps } from '../../modules/operations/shared/index.js';
import { planOrderDelivery, pendingByOrderLine, flowForAssistant } from '../../modules/flow/shared/index.js';
import { relatedBusiness } from '../../modules/overview/server/index.js';
import { flowFixture } from '../support/flow-fixture.js';

type StepOrder = Parameters<typeof orderNextSteps>[0];
type Related = Parameters<typeof orderNextSteps>[1];

const line = (id: number, productId: number, remainingQuantity: number) => ({
  id,
  productId,
  productName: '虚构箱' + productId,
  quantity: remainingQuantity,
  remainingQuantity,
  unit: '只',
});
const order = (lines: NonNullable<StepOrder['lines']>, extra: Partial<StepOrder> = {}): StepOrder => ({
  id: 9,
  status: '已确认',
  materialProgress: 'none',
  lines,
  ...extra,
});
const empty = { tasks: [], stocks: [], deliveries: [], purchases: [] };
const kinds = (o: StepOrder, r: Related) => orderNextSteps(o, r).steps.map((s) => s.kind);

test('安排订料：要生产、没关联采购单的订单先订料，再安排生产', () => {
  const next = orderNextSteps(order([line(1, 1, 10)]), empty);
  assert.deepEqual(
    next.steps.map((s) => s.kind),
    ['purchase', 'schedule'],
  );
  const step = next.steps[0];
  assert.equal(step.label, '安排订料');
  assert.deepEqual(step.params, { order: '9', products: '1' });
  // 生产中的订单也提示
  assert.deepEqual(kinds(order([line(1, 1, 10)], { status: '生产中' }), empty), ['purchase', 'schedule']);
});

test('安排订料：有有效采购、或服务端说已关联采购时不提示', () => {
  const active = { number: 'CG-虚构1', businessStatus: '已订货', arrivalProgress: '未到货' };
  assert.deepEqual(kinds(order([line(1, 1, 10)]), { ...empty, purchases: [active] }), ['schedule']);
  assert.deepEqual(kinds(order([line(1, 1, 10)], { materialProgress: 'pending' }), empty), ['schedule']);
  // 关联记录还没读到（purchases 不是数组）时不猜
  assert.deepEqual(kinds(order([line(1, 1, 10)]), { tasks: [], stocks: [], deliveries: [] }), ['schedule']);
  // 只有已取消或已归档的采购，等于没有关联采购
  assert.deepEqual(
    kinds(order([line(1, 1, 10)]), {
      ...empty,
      purchases: [
        { number: 'CG-虚构2', businessStatus: '已取消' },
        { number: 'CG-虚构3', businessStatus: '已订货', archived: true },
      ],
    })[0],
    'purchase',
  );
});

test('安排订料：库存够发、已经开工、待确认或已发完的订单不提示', () => {
  const stock = (productId: number, availableUnits: number) => ({ productId, unit: '只', availableUnits });
  assert.deepEqual(kinds(order([line(1, 1, 10)]), { ...empty, stocks: [stock(1, 10000)] }), ['delivery']);
  // 只够发一部分：还要生产，所以还要订料
  assert.deepEqual(kinds(order([line(1, 1, 10)]), { ...empty, stocks: [stock(1, 4000)] }), [
    'purchase',
    'schedule',
    'delivery',
  ]);
  const task = { id: 5, number: 'SC-虚构', productId: 1, quantity: '10', completed: '4', unit: '只', status: 'confirmed' };
  assert.deepEqual(kinds(order([line(1, 1, 10)]), { ...empty, tasks: [task] }), ['complete']);
  // 任务还没开工（完工 0）时纸板可能还没着落，仍然提示订料
  assert.ok(kinds(order([line(1, 1, 10)]), { ...empty, tasks: [{ ...task, completed: '0' }] }).includes('purchase'));
  assert.deepEqual(kinds(order([line(1, 1, 10)], { status: '待确认' }), null), ['confirm']);
  assert.equal(kinds(order([line(1, 1, 10)], { status: '待发货' }), empty).includes('purchase'), false);
  assert.equal(orderNextSteps(order([line(1, 1, 0)]), empty).done, '已全部发货');
});

test('安排订料：多产品只带还要生产的那几种，同一产品分几行只算一次', () => {
  const next = orderNextSteps(order([line(1, 1, 10), line(2, 2, 5), line(3, 2, 5)]), {
    ...empty,
    stocks: [{ productId: 1, availableUnits: 10000 }],
  });
  const step = next.steps.find((s) => s.kind === 'purchase');
  assert.ok(step);
  assert.equal(step.params?.products, '2');
  assert.match(step.detail || '', /虚构箱2/);
  assert.doesNotMatch(step.detail || '', /虚构箱1/);
});

test('下一步：已取消的订单不再给步骤；完工那一步带任务编号，已取消的任务不算排产；有待送货单时先把它送出去；采购没下单、没到齐写进提示', () => {
  const plain = (lines: NonNullable<StepOrder['lines']>, status = '已确认') => order(lines, { status, materialProgress: 'pending' });
  assert.equal(orderNextSteps(plain([line(1, 1, 10)], '已取消'), empty).done, '订单已取消');
  const task = { id: 5, number: 'SC-1', productId: 1, quantity: '10', completed: '4', unit: '只', status: 'confirmed' };
  assert.deepEqual(orderNextSteps(plain([line(1, 1, 10)]), { ...empty, tasks: [task] }).steps[0].params, { task: '5' });
  assert.deepEqual(kinds(plain([line(1, 1, 10)]), { ...empty, tasks: [{ ...task, status: 'cancelled' }] }), ['schedule']);
  const pending = { id: 7, number: 'SH-1', status: 'draft' };
  assert.equal(kinds(plain([line(1, 1, 10)]), { ...empty, deliveries: [pending] })[0], 'confirm_delivery');
  const noted = orderNextSteps(plain([line(1, 1, 10)]), {
    ...empty,
    purchases: [
      { number: 'CG-1', businessStatus: '待订货' },
      { number: 'CG-2', businessStatus: '已订货', arrivalProgress: '部分到货' },
      { number: 'CG-3', businessStatus: '已订货', arrivalProgress: '全部到货' },
      { number: 'CG-4', businessStatus: '已取消' },
    ],
  }).notes;
  assert.deepEqual(noted, ['采购 CG-1 还没有下单', '采购 CG-2 还没到齐']);
  assert.equal(purchaseNextSteps({ id: 1, businessStatus: '待订货' }).steps[0].kind, 'export');
  assert.equal(purchaseNextSteps({ id: 1, businessStatus: '已订货', arrivalProgress: '部分到货' }).steps[0].kind, 'arrival');
  assert.equal(purchaseNextSteps({ id: 1, businessStatus: '已订货', arrivalProgress: '全部到货' }).done, '已全部到货');
});

test('多产品订单里，已经做好且库存够的产品不再提醒排产', () => {
  const next = orderNextSteps(order([line(1, 1, 100), line(2, 2, 50)], { status: '生产中', materialProgress: 'pending' }), {
    ...empty,
    tasks: [
      { id: 1, number: 'SC-1', productId: 1, quantity: '100', completed: '100', unit: '只', status: 'confirmed' },
      { id: 2, number: 'SC-2', productId: 2, quantity: '50', completed: '10', unit: '只', status: 'confirmed' },
    ],
    stocks: [{ productId: 1, availableUnits: 100000 }],
  });
  assert.equal(next.steps.some((s) => s.kind === 'schedule'), false, 'A 已做好够发，B 还在做');
  assert.ok(next.steps.some((s) => s.kind === 'delivery'));
});

test('履约链按事实表达进度，逾期标在卡住的环节，没有依据的环节不算完成', () => {
  const states = (o: Parameters<typeof orderChain>[0]) => Object.fromEntries(orderChain(o, '2026-11-05').map((n) => [n.key, n.state]));
  assert.deepEqual(states({ status: '待确认', deliveryDate: '2026-01-01' }), { order: 'active', material: 'na', production: 'todo', delivery: 'todo' });
  assert.equal(states({ status: '已确认', deliveryDate: '2026-12-01' }).production, 'todo');
  assert.equal(states({ status: '已确认', deliveryDate: '2026-11-01' }).production, 'blocked');
  assert.equal(states({ status: '生产中', deliveryDate: '2026-12-01' }).production, 'active');
  const shipping = states({ status: '待发货', deliveryDate: '2026-11-01', shippingProgress: '部分发货' });
  assert.deepEqual([shipping.production, shipping.delivery], ['done', 'blocked']);
  assert.equal(states({ status: '已发货', deliveryDate: '2026-11-01', shippingProgress: '已发完' }).delivery, 'done');
  assert.equal(states({ status: '已取消', deliveryDate: '2026-11-01' }).production, 'na');
  assert.equal(states({ status: '已确认', deliveryDate: '2026-12-01', materialProgress: 'partial' }).material, 'active');
});

test('批量安排送货、安排生产扣掉已经排在待送货单上的数量，和单张下一步一致', () => {
  const f = flowFixture();
  try {
    const o = f.order(100);
    f.stockIn('60');
    f.draft('delivery', { customerId: f.customer.id, lines: [{ orderId: o.id, orderLineId: o.lines[0].id, stockId: f.finished.id, quantity: '60' }] });
    const rel = relatedBusiness(f.store, 'orders', o.id);
    const ord = trackedOrder(f.store, o.id);
    assert.ok(ord);
    // 生产：订单 100、待送货 60、可用 0 → 还要做 40
    assert.deepEqual(flowForAssistant.planProductionForOrders([ord], [rel], f.ops.items()).groups.map((g) => g.suggested), ['40']);
    const scheduled = orderNextSteps(ord, rel).steps.filter((s) => s.kind === 'schedule');
    assert.deepEqual(scheduled.map((s) => {
      assert.ok(s.params);
      return s.params.quantity;
    }), ['40']);
    // 送货：再入库 200，只再排剩下的 40，不会排到 160
    f.stockIn('200');
    const finished = f.ops.views.items().filter((i) => i.kind === 'finished');
    const current = trackedOrder(f.store, o.id);
    assert.ok(current);
    const plan = planOrderDelivery([current], finished, pendingByOrderLine(rel?.deliveries || []));
    assert.deepEqual(plan.groups.flatMap((g) => g.lines.map((l) => l.quantity)), ['40']);
  } finally {
    f.store.close();
  }
});
