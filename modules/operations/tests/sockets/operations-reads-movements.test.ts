// 插座 operationsReads 的验收测试：流水和结余、盘点、送货出库、按来源读这一组（插座在 modules/operations/server/sockets/operations-reads.ts）。
// 只经出口拿插座值；真实单据服务到货、领料完工、送货、撤销到货、盘点（虚构数据、内存库）。
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { randomUUID } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { registries } from '../../../core/server/index.js';
import { operationsReads as reads } from '../../server/index.js';
import { businessFixture } from '../../../../tests/support/flow-fixture.js';
import { businessChanges } from '../../../../tests/support/business-changes-fixture.js';
import { must } from '../../../../tests/support/read-result.js';

/** 纸板到货 100 张；任务 50 只完工 20 只（领 10 张）；送 5 只；又到货 30 张后撤销；纸板出库 2 张（备注“虚构领用”）；盘点纸板 */
function world() {
  const f = businessFixture();
  const arrived = f.arrival('100');
  const task = f.task('50');
  const made = f.production(task.id, '20');
  const sent = f.confirm('delivery', {
    customerId: f.customer.id,
    lines: [{ orderId: f.order.id, orderLineId: f.order.lines[0].id, stockId: f.finished.id, quantity: '5' }],
  });
  const undone = f.arrival('30');
  f.flow.reverse(undone.id, { version: f.flow.get(undone.id).version, reason: '虚构撤销', acknowledged: true }, f.actor);
  const move = (action: 'out' | 'adjust', quantity: string, notes: string) =>
    f.ops.move(
      f.raw.id,
      { expectedVersion: f.ops.items(true, f.raw.id)[0].version, requestId: randomUUID(), action, quantity, date: '2026-10-28', notes, acknowledged: true },
      f.actor,
    ).movementId;
  move('out', '2', '虚构领用');
  const counted = move('adjust', '80', '虚构盘点');
  const db = f.store.db;
  const of = (kind: string, id: number) => reads.sourceMovements(db, { kinds: [kind], ids: [String(id)] });
  return { f, db, arrived, made, sent, undone, counted, of };
}

test('按来源读流水、按库存品合计；最近的出库备注', () => {
  const w = world();
  const arrivals = w.of('flow_arrival', w.arrived.id);
  assert.deepEqual(arrivals.map((m) => [m.item_id, m.delta_units, m.action]), [[w.f.raw.id, 100000, arrivals[0].action]]);
  assert.deepEqual(reads.sourceMovements(w.db, { kinds: [], ids: [String(w.arrived.id)] }), []);
  assert.deepEqual([...reads.sourceTotals(w.db, 'flow_production', String(w.made.id))], [[w.f.raw.id, -10000], [w.f.finished.id, 20000]]);
  assert.deepEqual(reads.recentOutboundNotes(w.db, w.f.raw.id).slice(0, 2), ['虚构盘点', '虚构领用'], '盘亏也是出库，新的在前');
});

test('流水按日期段或某日以前读，截止点以后登记的不算；结余两种问法', () => {
  const w = world();
  const all = reads.movements(w.db, { dateRange: { from: '2000-01-01', to: '2999-12-31' } });
  assert.ok(all.length >= 7);
  const arrival = must(all.find((m) => m.source_kind === 'flow_arrival' && m.source_id === String(w.arrived.id)), '到货流水');
  assert.deepEqual([arrival.stock_name, arrival.kind, arrival.unit, arrival.delta_units], [w.f.raw.name, 'raw', '张', 100000]);
  assert.deepEqual(reads.movements(w.db, { before: '2000-01-01' }), []);
  const max = reads.maxMovementRowid(w.db);
  assert.ok(max >= all.length);
  const cutoff = { ranAt: '2999-12-31T00:00:00Z', maxRowid: 0 };
  assert.deepEqual(reads.movements(w.db, { before: '2999-12-31', cutoff }), []);
  assert.equal(reads.movements(w.db, { before: '2999-12-31', after: cutoff }).length, all.length);
  const nonzero = reads.balances(w.db, { before: '2999-12-31', nonzeroOnly: true });
  assert.deepEqual(nonzero.find((b) => b.stockId === w.f.finished.id)?.quantity, 15000);
  const eligible = reads.balances(w.db, { before: '2999-12-31', eligibleThrough: '2999-12-31' });
  assert.equal(eligible.find((b) => b.id === w.f.finished.id)?.qty, 15000);
  assert.deepEqual(reads.balances(w.db, { before: '2000-01-01', eligibleThrough: '2000-01-01' }), []);
});

test('撤销：原来那几笔流水按键找、冲回的日期、某日以前冲回过的库存品', () => {
  const w = world();
  const id = String(w.undone.id);
  const [found, missing] = reads.originalMovements(w.db, [
    { sourceId: id, itemId: w.f.raw.id, origin: 'flow_arrival', sign: 'in' },
    { sourceId: id, itemId: w.f.raw.id, origin: 'flow_arrival', sign: 'out' },
  ]);
  assert.deepEqual(found.map((m) => m.delta_units), [30000]);
  assert.deepEqual(missing, []);
  const date = must(reads.latestReversalDates(w.db, [id]).get(id), '冲回日期');
  assert.deepEqual(reads.reversalsThrough(w.db, { stockIds: [w.f.raw.id], end: date }), [{ sourceId: id, itemId: w.f.raw.id }]);
  assert.deepEqual(reads.reversalsThrough(w.db, { stockIds: [], end: date }), []);
});

test('送货出库：这个月有出库的送货单、按订单和产品合计', () => {
  const w = world();
  const month = must(w.of('flow_delivery', w.sent.id)[0], '送货流水').date.slice(0, 7);
  assert.deepEqual(reads.deliverySourceIds(w.db, month), [String(w.sent.id)]);
  assert.deepEqual(reads.deliveryTotals(w.db, month, [String(w.sent.id)]), [
    { orderId: w.f.order.id, productId: w.f.product.id, itemId: w.f.finished.id, unit: '只', quantity: 5000 },
  ]);
  assert.deepEqual(reads.deliveryTotals(w.db, month, []), []);
});

test('盘点：表头、单号和原文、某日以前的编号；游标以后改过的盘点；没装记号的连接答不上', () => {
  const w = world();
  const cursor = must(registries.changeTrail.cursor(w.db), '改动游标');
  assert.deepEqual(reads.adjustmentHeads(w.db).map((h) => [h.id, h.version, h.date]), [[w.counted, 1, '2026-10-28']]);
  assert.deepEqual(reads.adjustmentHeads(w.db, []), []);
  const [text] = reads.adjustmentTexts(w.db, [w.counted]);
  assert.match(must(text.number, '盘点单号'), new RegExp(w.f.raw.name));
  assert.match(text.text, /虚构盘点/);
  assert.deepEqual(reads.adjustmentIdsThrough(w.db, '2026-10-28'), [w.counted]);
  assert.deepEqual(reads.adjustmentIdsThrough(w.db, '2026-10-27'), []);
  assert.deepEqual(reads.changedAdjustments(w.db, cursor), []);
  businessChanges(w.f.store).reviseMovement(w.counted, { notes: '虚构：改了原因' });
  assert.deepEqual(reads.changedAdjustments(w.db, cursor), [w.counted]);
  assert.equal(reads.changedAdjustments(new DatabaseSync(':memory:'), 0), null);
});
