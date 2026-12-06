// 插座 flowForAssistant 的工具：助手拿它们拼工具目录。名字和种类、参数收对的拒错的，读工具读得出单据，
// 写工具出方案、执行后库里变了、要等卡片的带数据版本。重写单据流转时靠这些测试判断插座有没有接对。
// 全部是虚构数据，只用内存库。
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { today } from '../../../core/shared/index.js';
import { flowForAssistant } from '../../server/index.js';
import { clerk, flowFixture, localAdmin } from '../../../../tests/support/flow-fixture.js';
import { readAs } from '../../../../tests/support/read-result.js';
import { flowTool, planFlow, readFlow } from './flow-for-assistant-run.js';

const reads = ['flow.daily', 'inventory.batches', 'delivery.plan', 'production.plan', 'arrival.records', 'purchase_return.returnable'];
const writes = [
  'delivery.mark_delivered', 'flow.schedule', 'flow.propose_cancel', 'inventory.propose_movement',
  'flow.propose_production_completion', 'flow.propose_confirmation', 'flow.propose_reversal', 'flow.edit_info',
  'purchase_return.create', 'purchase_return.reverse', 'arrival.correct', 'delivery.correct', 'production.correct',
];
const list = z.array(z.looseObject({}));

test('19 条工具：只读的和写的各是这几条，各有说明，写的不走流程类', () => {
  const { tools } = flowForAssistant;
  assert.deepEqual(tools.map((t) => t.name).sort(), [...reads, ...writes].sort());
  assert.deepEqual(tools.filter((t) => t.risk === 'read').map((t) => t.name).sort(), [...reads].sort());
  assert.deepEqual(tools.filter((t) => t.risk !== 'read' && !t.commit).map((t) => t.name), [], '写工具都能按方案执行');
  assert.deepEqual(tools.filter((t) => t.confirmed || t.offers).map((t) => t.name), []);
  assert.equal(new Set(tools.map((t) => t.description)).size, tools.length, '说明不能都一样');
});

test('参数收对的、拒错的：多给的键、缺的必填、写错的值都被拒', () => {
  const good: Record<string, unknown> = {
    'flow.daily': { kind: 'task' },
    'inventory.batches': { stockId: 1 },
    'delivery.plan': { orderIds: [1] },
    'production.plan': { orderIds: [1] },
    'arrival.records': {},
    'purchase_return.returnable': { arrivalId: 1 },
    'delivery.mark_delivered': { id: 1, version: 1, date: '2026-10-28' },
    'flow.schedule': { id: 1, expectedVersion: 1, plannedDate: '2026-11-02', requestId: randomUUID() },
    'flow.propose_cancel': { id: 1, reason: '虚构取消' },
    'inventory.propose_movement': { id: 1, action: 'in', quantity: '5', date: '2026-10-21', notes: '虚构' },
    'flow.propose_confirmation': { id: 1 },
    'flow.propose_reversal': { id: 1, reason: '虚构' },
    'flow.edit_info': { id: 1, notes: '虚构' },
    'purchase_return.reverse': { id: 1, version: 1, reason: '虚构' },
    'arrival.correct': { id: 1, expectedVersion: 1, reason: '虚构', lines: [{ index: 0, quantity: '9' }] },
    'delivery.correct': { id: 1, expectedVersion: 1, reason: '虚构', lines: [{ index: 0, quantity: '9' }] },
    'production.correct': { id: 1, expectedVersion: 1, reason: '虚构', goodQuantity: '1' },
  };
  for (const [name, args] of Object.entries(good)) {
    assert.doesNotThrow(() => flowTool(name).check(args), name);
    assert.throws(() => flowTool(name).check({ ...(args as object), 虚构多余: 1 }), name + ' 多给的键');
  }
  assert.throws(() => flowTool('inventory.batches').check({ stockId: 1, productId: 2 }), '库存品和产品只能给一个');
  assert.throws(() => flowTool('delivery.mark_delivered').check({ id: 1, version: 1 }), '送达日期必填');
  assert.throws(() => flowTool('flow.propose_cancel').check({ id: 1, reason: '' }), '原因必填');
  assert.throws(() => flowTool('flow.propose_production_completion').check({ allActive: true }), '完工日期和产量必填');
  assert.throws(() => flowTool('purchase_return.create').check({ arrivalId: 1 }), '退货要写日期、原因和行');
  assert.throws(() => flowTool('delivery.plan').check({}), '库存和订单给一种');
});

test('读工具：到货记录、能退多少、某天的单据、成品批次、送货和生产试算都读得出夹具里的数据', () => {
  const f = flowFixture();
  try {
    const arrival = f.arrive('虚构送货单1', '100');
    const order = f.order(300);
    f.stockIn('120');
    const records = readAs(readFlow(f.store, clerk, 'arrival.records', {}), { records: z.unknown() });
    assert.ok(JSON.stringify(records.records).includes('虚构送货单1'));
    const returnable = readAs(readFlow(f.store, clerk, 'purchase_return.returnable', { arrivalId: arrival.id }), { canReturn: z.boolean(), lines: list });
    assert.equal(returnable.canReturn, true);
    assert.equal(returnable.lines.length, 1);
    const daily = readFlow(f.store, clerk, 'flow.daily', { kind: 'arrival', date: '2026-10-27' });
    assert.ok(JSON.stringify(daily).includes(arrival.number));
    const batches = readAs(readFlow(f.store, clerk, 'inventory.batches', { productId: f.product.id }), { stockItemId: z.number(), open: list });
    assert.equal(batches.stockItemId, f.finished.id);
    const delivery = readAs(readFlow(f.store, clerk, 'delivery.plan', { orderIds: [order.id] }), { groups: z.array(z.looseObject({ lines: list })) });
    assert.equal(delivery.groups[0].lines[0].orderNumber, order.number);
    const production = readAs(readFlow(f.store, clerk, 'production.plan', { orderIds: [order.id] }), { groups: z.array(z.looseObject({ suggested: z.string() })) });
    assert.equal(production.groups[0].suggested, '180', '订单 300 − 可用 120');
  } finally {
    f.store.close();
  }
});

test('写工具：到货核对、改说明、更正、冲销，生产任务改计划和取消，盘点出入库，出方案时库里不变、执行后变了', () => {
  const f = flowFixture();
  try {
    const draft = f.draft('arrival', { supplierId: f.supplier.id, reference: '虚构待核对', lines: [{ stockId: f.raw.id, item: { name: f.raw.name, unit: '张' }, quantity: '50' }] });
    const confirm = planFlow(f.store, clerk, 'flow.propose_confirmation', { id: draft.id });
    assert.equal(f.flow.get(draft.id).status, 'draft', '出方案不改库');
    confirm.commit();
    assert.equal(f.flow.get(draft.id).status, 'confirmed');

    planFlow(f.store, clerk, 'flow.edit_info', { id: draft.id, notes: '虚构改备注' }).commit();
    assert.equal(f.flow.get(draft.id).notes, '虚构改备注');

    const arrival = f.flow.get(draft.id);
    planFlow(f.store, clerk, 'arrival.correct', { id: arrival.id, expectedVersion: arrival.version, reason: '虚构点错', lines: [{ index: 0, quantity: '40' }] }).commit();
    assert.equal(f.flow.get(arrival.id).status, 'reversed', '原单撤销，另出替代单');

    const other = f.arrive('虚构送货单2', '10');
    planFlow(f.store, clerk, 'flow.propose_reversal', { id: other.id, reason: '虚构登记重了' }).commit();
    assert.equal(f.flow.get(other.id).status, 'reversed');

    const task = f.task({ productId: f.product.id, quantity: '10', unit: '只', plannedDate: '2026-10-30' });
    planFlow(f.store, clerk, 'flow.schedule', { id: task.id, expectedVersion: task.version, plannedDate: '2026-11-02', requestId: randomUUID() }).commit();
    assert.equal(f.flow.get(task.id, 'task').plannedDate, '2026-11-02');
    const scheduled = f.flow.get(task.id).version;
    planFlow(f.store, clerk, 'flow.propose_cancel', { id: task.id, reason: '虚构取消' }).commit();
    assert.ok(f.flow.get(task.id).version > scheduled, '取消了剩余计划');

    const before = f.ops.items(false, f.raw.id)[0].balanceUnits;
    planFlow(f.store, clerk, 'inventory.propose_movement', { id: f.raw.id, action: 'in', quantity: '5', date: '2026-10-21', notes: '虚构补入' }).commit();
    assert.equal(f.ops.items(false, f.raw.id)[0].balanceUnits - before, 5000);
  } finally {
    f.store.close();
  }
});

test('写工具：登记完工和更正完工、送货出库后确认送达和更正送货，完工卡片带数据版本', () => {
  const f = flowFixture();
  try {
    f.arrive('虚构送货单1', '100');
    const completion = planFlow(f.store, clerk, 'flow.propose_production_completion', {
      date: '2026-10-28',
      untasked: [{ productId: f.product.id, goodQuantity: '50', scrapQuantity: '0' }],
      materials: [{ stockId: f.raw.id, unit: '张', issued: '5', returned: '0' }],
      allocation: 'shared-proportional',
    });
    assert.ok(readAs(completion.stamp(), { products: list, items: list }).products.length > 0, '卡片绑着产品和库存');
    completion.commit();
    const production = f.flow.list('production')[0];
    assert.equal(production.goodQuantity, '50');
    planFlow(f.store, localAdmin(), 'production.correct', { id: production.id, expectedVersion: production.version, reason: '虚构点错', goodQuantity: '48' }).commit();
    assert.equal(f.flow.get(production.id).status, 'reversed');

    const order = f.order(30);
    const delivery = f.confirm('delivery', {
      customerId: f.customer.id,
      lines: [{ orderId: order.id, orderLineId: order.lines[0].id, stockId: f.finished.id, quantity: '30' }],
    });
    planFlow(f.store, clerk, 'delivery.mark_delivered', { id: delivery.id, version: delivery.version, date: today() }).commit();
    assert.equal(f.flow.get(delivery.id, 'delivery').deliveredAt, today());
    const shipped = f.flow.get(delivery.id);
    planFlow(f.store, clerk, 'delivery.correct', { id: shipped.id, expectedVersion: shipped.version, reason: '虚构点错', lines: [{ index: 0, quantity: '20' }] }).commit();
    assert.equal(f.flow.get(delivery.id).status, 'reversed');
  } finally {
    f.store.close();
  }
});

test('写工具：采购退货和撤销退货，卡片绑着可退数量和退货单版本', () => {
  const f = flowFixture();
  try {
    const arrival = f.arrive('虚构送货单1', '100');
    const create = planFlow(f.store, clerk, 'purchase_return.create', {
      arrivalId: arrival.id, date: '2026-10-28', reason: '虚构退货', lines: [{ lineIndex: 0, quantity: '5' }],
    });
    assert.ok(readAs(create.stamp(), { lines: list, returns: z.array(z.unknown()) }).lines.length > 0);
    create.commit();
    const returned = readAs(readFlow(f.store, clerk, 'purchase_return.returnable', { arrivalId: arrival.id }), { returns: z.array(z.looseObject({ id: z.number(), version: z.number() })) }).returns[0];
    const reverse = planFlow(f.store, localAdmin(), 'purchase_return.reverse', { id: returned.id, version: returned.version, reason: '虚构退错了' });
    assert.deepEqual(readAs(reverse.stamp(), { id: z.number() }).id, returned.id);
    reverse.commit();
    const after = readAs(readFlow(f.store, clerk, 'purchase_return.returnable', { arrivalId: arrival.id }), { returns: z.array(z.looseObject({ status: z.string() })) }).returns[0];
    assert.notEqual(after.status, '已退货');
  } finally {
    f.store.close();
  }
});
