// 插座 flowForAssistant 的卡片和读法：确认卡片上的单据和采购退货（cards）、全部单据的版本号（没写模块的方案绑定），
// 还没核对的单据（删除要不要密码），库存一致性核对（系统体检）。
// 重写单据流转时靠这些测试判断插座有没有接对。全部是虚构数据，只用内存库。
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { z } from 'zod';
import { AppError, type Store } from '../../../core/server/index.js';
import { flowForAssistant } from '../../server/index.js';
import { clerk, flowFixture } from '../../../../tests/support/flow-fixture.js';
import { readAs } from '../../../../tests/support/read-result.js';
import { contextOf, planFlow, readFlow } from './flow-for-assistant-run.js';

/** 目录里的一种卡片，没有报错 */
function card(kind: string) {
  const found = flowForAssistant.cards.find((c) => c.kind === kind);
  if (!found) throw new Error('没有这种卡片：' + kind);
  return found;
}
/** 按这种卡片的读法读一条，读不到报错 */
function read(store: Store, kind: string, id: number) {
  const row = card(kind).read(contextOf(store), id, clerk);
  if (!row) throw new Error('读不到 ' + kind + ' ' + id);
  return row;
}
const ids = (rows: unknown[]) => z.array(z.looseObject({ id: z.number() })).parse(rows).map((r) => r.id);

test('还没核对的单据：按种类给编号，核对过的不算；不是单据种类的是空的', () => {
  const f = flowFixture();
  try {
    const arrival = f.draft('arrival', { supplierId: f.supplier.id, reference: '虚构草稿', lines: [{ stockId: f.raw.id, item: { name: f.raw.name, unit: '张' }, quantity: '5' }] });
    const checked = f.arrive('虚构已核对', '3');
    assert.deepEqual(flowForAssistant.draftIds(f.store, 'arrival'), [arrival.id]);
    assert.equal(flowForAssistant.draftIds(f.store, 'arrival').includes(checked.id), false);
    assert.deepEqual(flowForAssistant.draftIds(f.store, 'delivery'), []);
    assert.deepEqual(flowForAssistant.draftIds(f.store, 'customers'), []);
  } finally {
    f.store.close();
  }
});

test('库存一致性核对：干净的库里每项都是空的', () => {
  const f = flowFixture();
  try {
    f.arrive('虚构到货', '30');
    assert.deepEqual(flowForAssistant.inventoryConsistency(f.store), {
      reversedNotZero: [], pendingWithMovements: [], effectiveWithReversals: [], orphanMovements: [], ledgerMismatches: [],
      receivedMismatches: [], taskProgressMismatches: [], unfinished: [], unreadableDocuments: [],
    });
  } finally {
    f.store.close();
  }
});

test('卡片目录：四种单据在前、按种类认方案里的单据，归档标记记成 flow_<种类>；人能改的字段照各自的参数结构', () => {
  assert.deepEqual(flowForAssistant.cards.map((c) => c.kind), ['arrival', 'task', 'production', 'delivery', 'purchase_return']);
  assert.deepEqual(flowForAssistant.cards.map((c) => c.archivedAs), ['flow_arrival', 'flow_task', 'flow_production', 'flow_delivery', undefined]);
  assert.equal(card('delivery').owns?.({ kind: 'delivery' }), true);
  assert.equal(card('delivery').owns?.({ kind: 'arrival' }), false);
  assert.equal(card('purchase_return').owns, undefined);
  assert.ok(card('delivery').editable?.top.includes('customerId'));
  assert.ok(card('delivery').editable?.lines.includes('quantity'));
  assert.ok(card('production').editable?.lines.includes('issued'), '完工单的领料另列');
  assert.deepEqual(card('task').editable?.lines, []);
  assert.equal(card('purchase_return').editable, undefined);
});

test('送货单卡片：读出带客户名，标题带单号和客户，新建写每行摘要；作为目标时更正逐行写前后，别的列原单每行', () => {
  const f = flowFixture();
  try {
    f.stockIn('100');
    const order = f.order(30);
    const delivery = f.confirm('delivery', {
      customerId: f.customer.id,
      lines: [{ orderId: order.id, orderLineId: order.lines[0].id, stockId: f.finished.id, quantity: '30' }],
    });
    const ctx = contextOf(f.store),
      c = card('delivery'),
      row = read(f.store, 'delivery', delivery.id);
    assert.equal(row.customerName, f.customer.name);
    assert.equal(c.title(row), '送货单 ' + delivery.number + '（' + f.customer.name + '）');
    const lines = c.lines?.(ctx, row) ?? [];
    assert.equal(lines.length, 1);
    assert.ok(lines[0].label === '第 1 行' && lines[0].value.includes('30'), JSON.stringify(lines));
    const fresh = c.fresh?.(ctx, row) ?? '';
    assert.ok(fresh.startsWith('送货单（' + f.customer.name + '）：') && fresh.includes('30'), fresh);
    assert.equal(c.brief, undefined, '摘要写在新建的标题里');
    const corrected = planFlow(f.store, clerk, 'delivery.correct', {
      id: delivery.id, expectedVersion: delivery.version, reason: '虚构点错', lines: [{ index: 0, quantity: '20' }],
    }).plan;
    const detail = c.detail?.(ctx, corrected, row, row) ?? [];
    assert.ok(detail.some((l) => l.label === '第 1 行' && l.value.includes('30') && l.value.includes('20')), JSON.stringify(detail));
    const reversal = planFlow(f.store, clerk, 'flow.propose_reversal', { id: delivery.id, reason: '虚构' }).plan;
    assert.deepEqual(c.detail?.(ctx, reversal, row, row), lines);
    assert.ok(ids(c.versions?.(f.store) ?? []).includes(delivery.id));
    assert.throws(() => c.read(ctx, delivery.id + 100, clerk), (e: unknown) => e instanceof AppError && e.status === 404);
  } finally {
    f.store.close();
  }
});

test('到货单、生产任务卡片：到货带供应商名；生产任务只写一行产品；版本号只取这种单据', () => {
  const f = flowFixture();
  try {
    const ctx = contextOf(f.store);
    const arrival = f.arrive('虚构到货', '30');
    const a = read(f.store, 'arrival', arrival.id);
    assert.equal(a.supplierName, f.supplier.name);
    assert.equal(card('arrival').title(a), '到货单 ' + arrival.number + '（' + f.supplier.name + '）');
    const task = f.task({ productId: f.product.id, quantity: '10', unit: '只', orderIds: [], notes: '' });
    const t = read(f.store, 'task', task.id);
    assert.deepEqual(card('task').lines?.(ctx, t), [{ label: '产品', value: f.product.name + ' 10 只' }]);
    assert.equal(card('task').fresh?.(ctx, t), '生产任务：' + f.product.name + ' 10 只');
    assert.ok(ids(card('task').versions?.(f.store) ?? []).includes(task.id));
    assert.equal(ids(card('arrival').versions?.(f.store) ?? []).includes(task.id), false);
    assert.deepEqual(ids(flowForAssistant.documentVersions(f.store)), [arrival.id, task.id].sort((x, y) => x - y));
  } finally {
    f.store.close();
  }
});

test('采购退货卡片：按退货单读，标题带退货单号，新建的只写“采购退货”', () => {
  const f = flowFixture();
  try {
    const arrival = f.arrive('虚构送货单1', '100');
    planFlow(f.store, clerk, 'purchase_return.create', {
      arrivalId: arrival.id, date: '2026-10-28', reason: '虚构退货', lines: [{ lineIndex: 0, quantity: '5' }],
    }).commit();
    const returned = readAs(readFlow(f.store, clerk, 'purchase_return.returnable', { arrivalId: arrival.id }), { returns: z.array(z.looseObject({ id: z.number() })) }).returns[0];
    const c = card('purchase_return'),
      row = read(f.store, 'purchase_return', returned.id);
    assert.equal(c.title(row), '采购退货 ' + row.number);
    assert.equal(c.fresh?.(contextOf(f.store), row), '采购退货');
  } finally {
    f.store.close();
  }
});
