// 插座 operationsForAssistant 的工具（订货单 order_batch.*、盘点出入库 inventory.propose_movement）和卡片读订货单：
// 名字和种类、参数收对的拒错的、读得出合并预览和到货进度、登记到货、改到货安排和出入库出方案后执行库里变了。重写采购库存时靠这些测试判断插座有没有接对。
// 全部是虚构数据，只用内存库。
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { test } from 'node:test';
import { z } from 'zod';
import { operationsForAssistant } from '../../server/index.js';
import { actor } from '../../../../tests/support/actor-fixture.js';
import { businessBase } from '../../../../tests/support/business-base-fixture.js';
import { readAs } from '../../../../tests/support/read-result.js';
import { batchTool, cardOf, contextOf, planBatch, readBatch } from './operations-for-assistant-run.js';

const names = [
  'order_batch.draft', 'order_batch.list', 'order_batch.get', 'order_batch.schedule', 'order_batch.receive', 'inventory.propose_movement',
];
const rows = z.array(z.looseObject({ row: z.number() }));
/** 库存品的版本号带结余 */
const balances = z.array(z.looseObject({ id: z.number(), balance: z.number() }));

/** 一家供应商、一种纸板、一张已订货 1000 张的采购单（还没有订货单） */
function fixture() {
  const base = businessBase(actor);
  const supplier = base.supplier();
  const item = base.raw({ name: '虚构纸板A', length: 1000, width: 800, dimensionUnit: 'mm', material: 'K=A', flute: 'B' });
  const purchase = (status: string) =>
    base.ops.savePurchase({
      supplierId: supplier.id, orderDate: '2026-11-01', expectedDate: null, status, notes: '',
      lines: [{ ...item, stockItemId: item.id, quantity: '1000', unitPrice: '1.2', priceBasis: 'quantity' }],
    }, actor);
  return { base, store: base.store, supplier, item, purchase };
}

test('六条工具：订货单三条只读、两条要确认，盘点出入库高风险，各有说明', () => {
  const { tools } = operationsForAssistant;
  assert.deepEqual(tools.map((t) => t.name), names);
  assert.deepEqual(tools.map((t) => t.risk), ['read', 'read', 'read', 'review', 'review', 'high']);
  assert.deepEqual(tools.filter((t) => t.confirmed || t.offers).map((t) => t.name), []);
  assert.equal(new Set(tools.map((t) => t.description)).size, names.length);
});

test('参数收对的、拒错的', () => {
  assert.doesNotThrow(() => batchTool('order_batch.draft').check({ purchaseIds: [1] }));
  assert.throws(() => batchTool('order_batch.draft').check({ purchaseIds: [] }), '至少一张采购单');
  assert.doesNotThrow(() => batchTool('order_batch.list').check({}));
  assert.throws(() => batchTool('order_batch.get').check({ id: 0 }));
  assert.throws(() => batchTool('order_batch.schedule').check({ id: 1, schedule: [] }), '版本必填');
  const receive = { purchaseId: 1, requestId: randomUUID(), date: '2026-11-05', rows: [{ row: 1, quantity: '10', rejectedQuantity: '0' }] };
  assert.doesNotThrow(() => batchTool('order_batch.receive').check(receive));
  assert.throws(() => batchTool('order_batch.receive').check({ ...receive, rows: [{ row: 1, quantity: '10' }] }), '拒收数量要明确写');
});

test('合并预览读得出行号和数量，不露行键', () => {
  const f = fixture();
  try {
    const a = f.purchase('待订货');
    const draft = readAs(readBatch(f.store, actor, 'order_batch.draft', { purchaseIds: [a.id] }), { rows });
    assert.deepEqual(draft.rows.map((r) => [r.row, r.ordered, r.key]), [[1, '1000', undefined]]);
  } finally {
    f.store.close();
  }
});

test('登记到货：按订货单版本出方案、执行后入库；查得到进度、改得了到货安排，卡片读得到带行键的订货单', () => {
  const f = fixture();
  try {
    const a = f.purchase('已订货');
    const batchOf = () => readAs(readBatch(f.store, actor, 'order_batch.get', { purchaseId: a.id }), { id: z.number(), version: z.number(), rows });
    const ordered = batchOf();
    const receive = planBatch(f.store, actor, 'order_batch.receive', {
      id: ordered.id, expectedVersion: ordered.version, requestId: randomUUID(), date: '2026-11-05',
      rows: [{ row: 1, quantity: '400', rejectedQuantity: '0' }],
    });
    assert.equal(receive.plan.args.id, ordered.id);
    assert.equal(batchOf().rows[0].received, '0', '出方案不落库');
    receive.commit();
    const batch = batchOf();
    assert.equal(batch.rows[0].received, '400');
    const listed = readAs(readBatch(f.store, actor, 'order_batch.list', {}), { batches: z.array(z.looseObject({ id: z.number() })) });
    assert.deepEqual(listed.batches.map((b) => b.id), [batch.id]);
    planBatch(f.store, actor, 'order_batch.schedule', {
      id: batch.id, expectedVersion: batch.version, schedule: [{ row: 1, quantity: '600', dueDate: '2026-11-20' }],
    }).commit();
    const card = readAs(cardOf('order_batch').read(contextOf(f.store), batch.id, actor), { rows: z.array(z.looseObject({ key: z.string(), schedule: z.array(z.looseObject({ dueDate: z.string().nullable() })) })) });
    assert.ok(card.rows[0].schedule.some((s) => s.dueDate === '2026-11-20'), '改的到货安排读得到');
    assert.ok(card.rows[0].key.length > 1, '卡片比前后要行键');
    assert.throws(() => cardOf('order_batch').read(contextOf(f.store), batch.id + 99, actor), (e: unknown) => e instanceof Error && 'status' in e && e.status === 404);
  } finally {
    f.store.close();
  }
});

test('盘点和手工出入库：出方案时试一遍、库里不变，执行后记一笔；多给的键、没有的库存品被拒', () => {
  const f = fixture();
  try {
    const balance = () => balances.parse(cardOf('stock_items').versions?.(f.store)).find((s) => s.id === f.item.id)?.balance ?? 0;
    const args = { id: f.item.id, action: 'in', quantity: '5', date: '2026-10-21', notes: '虚构补入' };
    assert.throws(() => batchTool('inventory.propose_movement').check({ ...args, 虚构多余: 1 }), '多给的键');
    const before = balance();
    const move = planBatch(f.store, actor, 'inventory.propose_movement', args);
    assert.equal(move.plan.label, '手工入库');
    assert.equal(balance(), before, '出方案不落库');
    move.commit();
    assert.equal(balance() - before, 5000);
    assert.throws(() => planBatch(f.store, actor, 'inventory.propose_movement', { ...args, id: f.item.id + 99 }), /库存品不存在/);
  } finally {
    f.store.close();
  }
});
