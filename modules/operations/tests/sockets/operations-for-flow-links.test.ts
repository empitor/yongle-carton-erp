// 插座 operationsForFlow 的连带和快照：采购明细归哪张订单、删单据时流水怎么连带、这次删掉的编号、
// 预览摘要里引用的快照、订货单存的到货安排。重写采购库存时靠这些测试判断插座有没有接对。全部是虚构数据，只用内存库。
import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { DeletionGraph, DeletionRow } from '../../../core/server/index.js';
import { operationsForFlow } from '../../server/index.js';
import { actor } from '../../../../tests/support/actor-fixture.js';
import { businessBase, standardRecords } from '../../../../tests/support/business-base-fixture.js';

/** 删除图的样子：每张表的行、标成要删的编号，记下删了哪些、改了哪些 */
function graph(rows: Record<string, DeletionRow[]>, policy: DeletionGraph['policy'], deleted: Record<string, number[]> = {}) {
  const removed: DeletionRow[] = [],
    patched: DeletionRow[] = [];
  let choices = 0;
  const g: DeletionGraph = {
    policy,
    rows: (table) => rows[table] ?? [],
    gone: () => false,
    remove: (_table, row) => (removed.push(row), true),
    patch: (_table, row, value) => void patched.push({ ...row, ...value }),
    changed: (_table, row) => row,
    ids: (table) => new Set(deleted[table] ?? []),
    byId: () => new Map(),
    countInventoryChoice: () => void choices++,
  };
  return { g, removed, patched, choices: () => choices };
}

test('采购明细归哪张订单：明细写了的优先，否则按采购单；采购单不在是 null', () => {
  const purchase = { customerOrderId: 7, lines: [{ id: 1, customerOrderId: 9 }, { id: 2, customerOrderId: null }] };
  assert.equal(operationsForFlow.lineOrderId(purchase, 1), 9);
  assert.equal(operationsForFlow.lineOrderId(purchase, 2), 7);
  assert.equal(operationsForFlow.lineOrderId(null, 1), null);
});

test('删单据时流水的连带：库存重算就删掉来源被删的流水，保留就改成系统维护；别的流水不动', () => {
  const movements = [
    { __rowid: 1, id: 'm1', source_kind: 'flow_arrival', source_id: 5, delta_units: 1000 },
    { __rowid: 2, id: 'm2', source_kind: 'purchase_return', source_id: 3, delta_units: -100 },
    { __rowid: 3, id: 'm3', source_kind: 'manual', source_id: null, delta_units: 10 },
  ];
  const recalc = graph({ stock_movements: movements }, 'recalculate');
  operationsForFlow.movementDeletion.unlinkSources(recalc.g, new Set([5]), new Set([3]));
  assert.deepEqual(recalc.removed.map((r) => r.id), ['m1', 'm2']);
  assert.equal(recalc.choices(), 2);
  const keep = graph({ stock_movements: movements }, 'preserve');
  operationsForFlow.movementDeletion.unlinkSources(keep.g, new Set([5]), new Set());
  assert.deepEqual(keep.patched.map((r) => [r.id, r.source_kind, r.source_id]), [['m1', 'database-maintenance', null]]);
});

test('这次删掉的流水编号；一张单据删掉的流水是出库、入库还是都有', () => {
  const { g } = graph({}, 'recalculate', { stock_movements: [4, 5] });
  assert.deepEqual([...operationsForFlow.movementDeletion.ids(g)], [4, 5]);
  const deleted = (rows: Omit<DeletionRow, '__rowid'>[]) => ({ deleted: (table: string) => (table === 'stock_movements' ? rows.map((r, i) => ({ ...r, __rowid: i + 1 })) : []) });
  const { removedForDocument } = operationsForFlow.movementDeletion;
  assert.equal(removedForDocument(deleted([{ source_kind: 'flow_delivery', source_id: 8, delta_units: -5 }]), 8), 'out');
  assert.equal(removedForDocument(deleted([{ source_kind: 'flow_arrival', source_id: 8, delta_units: 5 }]), 8), 'in');
  assert.equal(
    removedForDocument(deleted([
      { source_kind: 'flow_production', source_id: 8, delta_units: -5 },
      { source_kind: 'flow_production', source_id: 8, delta_units: 5 },
    ]), 8),
    'both',
  );
  assert.equal(removedForDocument(deleted([{ source_kind: 'flow_arrival', source_id: 9, delta_units: 5 }]), 8), undefined);
});

test('这次删掉的库存品、供应商、采购单、采购明细编号', () => {
  const { g } = graph({}, 'recalculate', { stock_items: [1], suppliers: [2], purchases: [3], purchase_lines: [4, 5] });
  const ids = operationsForFlow.deletionIds(g);
  assert.deepEqual([[...ids.stocks], [...ids.suppliers], [...ids.purchases], [...ids.purchaseLines]], [[1], [2], [3], [4, 5]]);
});

test('引用快照：表、编号、版本、归档没有；改了版本跟着变', () => {
  const base = businessBase(actor);
  try {
    const { supplier, raw } = standardRecords(base);
    const { referenceSnapshots: snap } = operationsForFlow;
    assert.deepEqual(snap.supplier(base.store, supplier.id), ['suppliers', supplier.id, supplier.version, false]);
    assert.deepEqual(snap.purchase(base.store, 999), ['purchases', 999, undefined, false], '没有这张采购单：版本是空的');
    const before = snap.stock(base.store, raw.id);
    base.store.markArchived('stock_items', raw.id, actor.id);
    assert.deepEqual(snap.stock(base.store, raw.id), [before[0], before[1], before[2], true]);
    assert.equal(snap.stockArchived(base.store, raw.id), true);
  } finally {
    base.store.close();
  }
});

test('订货单存的到货安排读成一段段的安排，读不出来按坏数据报', () => {
  const entries = [{ rowKey: 'row-1', quantityUnits: 2000, dueDate: '2026-11-01' }];
  assert.deepEqual(operationsForFlow.readBatchSchedule(JSON.stringify(entries), 4), entries);
  assert.throws(() => operationsForFlow.readBatchSchedule('[{"rowKey":1}]', 4), /对不上/);
});
