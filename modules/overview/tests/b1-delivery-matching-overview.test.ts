// 业务总览规格核对（modules/overview/web/order-production.ts、modules/overview/server/workbench.ts）：
// 规格对不上的明细在订单详情生产提示和今日页待排产/可发货里与“下一步”一致。
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { today } from '../../core/shared/index.js';
import { trackedOrder } from '../../sales/tests/sales-support-fixture.js';
import { orderSchema } from '../../sales/shared/index.js';
import { buildToday } from '../server/workbench.js';
import { orderNextSteps } from '../shared/index.js';
import { productionHint, productionReasons } from '../web/order-production.js';
import { actor } from '../../../tests/support/actor-fixture.js';
import { businessBase, manualWrite } from '../../../tests/support/business-base-fixture.js';
import { salesWrites } from '../../../tests/support/sales-writes.js';
import { operationsForFlow } from '../../operations/server/index.js';

test('订单详情“生产任务都已完工，订单还没做齐”：规格对不上的明细不说“还没排产”，说去核对订单明细，和“下一步”的黄色提示同一句', () => {
  const stock = { id: 7, productId: 1, length: 270, width: 110, height: 240, dimensionUnit: 'mm', specification: '270 × 110 × 240 mm / W=A / E', availableUnits: 0 };
  const other = { id: 8, productId: 2, length: 300, width: 200, height: 150, dimensionUnit: 'mm', specification: '300 × 200 × 150 mm', availableUnits: 0 };
  const order = (specification: string) => ({
    id: 1,
    number: '虚构单1',
    customerId: 1,
    status: '生产中',
    deliveryDate: '2026-11-20',
    materialProgress: 'none' as const,
    lines: [
      { id: 11, productId: 2, productName: '虚构五金箱', specification: '300*200*150', quantity: 100, remainingQuantity: 0, unit: '只' },
      { id: 12, productId: 1, productName: '虚构彩箱', specification, quantity: 100, remainingQuantity: 100, unit: '只' },
    ],
  });
  const tasks = [{ id: 5, number: 'SC-虚构-5', status: 'confirmed', productId: 2, quantity: '100', completed: '100', orderIds: [1] }];
  const related = { tasks, stocks: [stock, other], deliveries: [], purchases: [] };
  const wrong = productionReasons(order('260×110×240'), related);
  const steps = orderNextSteps(order('260×110×240'), related);
  assert.deepEqual(wrong.map((r) => r.kind), ['mismatch']);
  assert.equal(wrong[0].text, steps.notes[0], '和订单详情“下一步”同一句');
  assert.match(productionHint(wrong), /虚构彩箱：规格和产品现在的不一样.+请核对这张订单的明细，核对好之前送不了货。$/);
  assert.doesNotMatch(productionHint(wrong), /还没排产/);
  assert.deepEqual(
    productionReasons(order('270*110*240'), related).map((r) => r.text),
    ['虚构彩箱 还没排产'],
  );
  assert.deepEqual(productionReasons(order('260×110×240'), { tasks }).map((r) => r.kind), ['unscheduled']);
});

test('今日页“待排产”只排还要做的产品：只剩规格对不上那一行的订单不进待排产、进“要核对订单”；另一种产品还缺货时，待排产那一步是它，规格提示挂在行下', () => {
  const base = businessBase(actor),
    { store, ops, flow } = base;
  try {
    const day = today();
    const confirm = (doc: { id: number }) => base.check(doc);
    const customer = base.customer({ name: '虚构待排产客户' });
    const [box, color] = (
      [
        ['虚构五金箱', 300, 200, 150],
        ['虚构彩箱', 260, 110, 240],
      ] as const
    ).map(([name, length, width, height]) => base.product({ name, length, width, height, dimensionUnit: 'mm', material: 'A=A', flute: 'B' }));
    for (const p of [box, color])
      base.finished(p, { name: p.name, length: p.length, width: p.width, height: p.height, dimensionUnit: 'mm' });
    const raw = base.raw({ name: '虚构待排产纸板' }, { quantity: '100', date: day });
    const order = (quantities: [number, number]) =>
      salesWrites(store).saveOrder(
        orderSchema.parse({
          customerId: customer.id,
          orderDate: '2026-10-01',
          deliveryDate: '2026-12-30',
          status: '已确认',
          lines: [box, color].map((p, i) => ({ productId: p.id, productName: p.name, specification: `${p.length}×${p.width}×${p.height}`, quantity: quantities[i], unit: '只', unitPriceCents: 100 })),
        }),
      );
    const first = order([1000, 500]);
    const task = flow.save('task', { date: day, plannedDate: day, productId: box.id, quantity: '1000', unit: '只', orderIds: [first.id], notes: '' }, actor);
    confirm(flow.save('production', { date: day, taskId: task.id, productId: box.id, goodQuantity: '1000', scrapQuantity: '0', operator: '虚构机长', materials: [{ stockId: raw.id, issued: '10', returned: '0' }] }, actor));
    const stockOf = (productId: number) => {
      const found = ops.items(false).find((i) => i.kind === 'finished' && i.productId === productId);
      assert.ok(found, '有这个产品的成品库存品');
      return found;
    };
    confirm(flow.save('delivery', { date: day, customerId: customer.id, lines: [{ orderId: first.id, orderLineId: first.lines[0].id, stockId: stockOf(box.id).id, quantity: '1000' }] }, actor));
    const second = order([600, 300]);
    const current = salesWrites(store).product(color.id, true);
    assert.ok(current, '彩箱产品还在');
    manualWrite(store, { entity: 'products', action: 'update', id: color.id, input: { ...current, length: 270 } }, actor);
    const view = buildToday(store, day);
    const row = (id: number) => view.todo.find((r) => r.id === id);
    assert.equal(row(first.id), undefined);
    assert.ok(view.specMismatch.some((r) => r.id === first.id));
    const firstMismatch = view.specMismatch.find((r) => r.id === first.id);
    assert.ok(firstMismatch, '第一张在“要核对订单”里');
    assert.match(firstMismatch.mismatches[0], /^虚构彩箱：规格和产品现在的不一样/);
    const next = row(second.id);
    assert.ok(next, '第二张在待办里');
    assert.equal(next.group, 'schedule');
    assert.equal(next.step.params.product ?? next.step.params.products, String(box.id));
    assert.match(next.mismatches[0], /^虚构彩箱：规格和产品现在的不一样/);
  } finally {
    store.close();
  }
});

test('今日页和订单下一步、送货同一个规格判断：规格对不上的订单不进“可发货”、不占别的订单的库存，提示和订单详情同一句', () => {
  const base = businessBase(actor),
    { store, flow } = base;
  try {
    const customer = base.customer({ name: '虚构测试客户' });
    const product = base.product({ name: '虚构纸箱A-300x200x150', length: 300, width: 200, height: 150, dimensionUnit: 'mm', material: '虚构三层瓦楞纸板', flute: 'B楞' });
    const order = base.order(
      customer,
      [{ productId: product.id, productName: product.name, specification: '虚构纸箱A-300x200x150', quantity: 1000, unitPriceCents: 350, notes: '' }],
      { orderDate: '2026-11-09', deliveryDate: '2026-11-20', notes: '', costs: null },
    );
    const stock = base.finished(
      product,
      { name: product.name, specification: '300 × 200 × 150 mm / 虚构三层瓦楞纸板 / B楞' },
      { quantity: '1000', date: '2026-11-09' },
    );
    const item = () => operationsForFlow.stock(flow.store).views.items(true, stock.id)[0];
    const wrong = salesWrites(store).saveOrder(
      orderSchema.parse({
        customerId: customer.id,
        orderDate: '2026-11-09',
        deliveryDate: '2026-11-15',
        status: '已确认',
        lines: [{ productId: product.id, productName: product.name, specification: '260x200x150', quantity: 1000, unit: '只', unitPriceCents: 350 }],
      }),
    );
    const view = buildToday(store, '2026-11-12');
    const ids = (rows: { id: number }[]) => rows.map((r) => r.id);
    assert.ok(!ids(view.ready).includes(wrong.id));
    assert.ok(!view.todo.some((r) => r.id === wrong.id && r.group === 'ship'));
    assert.ok(ids(view.ready).includes(order.id));
    assert.ok(view.todo.some((r) => r.id === order.id && r.group === 'ship'));
    const wrongOrder = trackedOrder(store, wrong.id);
    assert.ok(wrongOrder);
    const steps = orderNextSteps(wrongOrder, { tasks: [], stocks: [item()], deliveries: [], purchases: [] });
    assert.deepEqual(ids(view.specMismatch), [wrong.id]);
    assert.deepEqual(view.specMismatch[0].mismatches, steps.notes);
    assert.match(view.specMismatch[0].mismatches[0], /规格和产品现在的不一样，订单明细写的是 260 × 200 × 150.+核对好之前送不了货/);
    assert.equal(view.todo.find((r) => r.id === order.id)?.mismatches.length, 0);
  } finally {
    store.close();
  }
});
